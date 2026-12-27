const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
  maxHttpBufferSize: 10 * 1024 * 1024 // 10MB for snapshots
});

app.use(cors());
app.use(express.json({ limit: '10mb' }));
const staticDir = fs.existsSync(path.join(__dirname, 'public', 'index.html'))
  ? path.join(__dirname, 'public')
  : __dirname;
app.use(express.static(staticDir));

// In-memory store for meetings (persists while server runs)
// Structure: roomId -> { hostId, locked, createdAt, participants: Map, attendance: [], chat: [] }
const rooms = new Map();

// Persistent store for scheduled meetings
const schedulesFile = path.join(__dirname, 'schedules.json');
let scheduledMeetings = [];
try {
  if (fs.existsSync(schedulesFile)) {
    scheduledMeetings = JSON.parse(fs.readFileSync(schedulesFile, 'utf8')) || [];
  }
} catch {
  scheduledMeetings = [];
}

function saveSchedules() {
  try {
    fs.writeFileSync(schedulesFile, JSON.stringify(scheduledMeetings, null, 2), 'utf8');
  } catch (err) {
    console.warn('Could not save schedules:', err.message);
  }
}

// Optional LiveKit SFU token endpoint (zero extra dependencies, uses built-in crypto HS256 JWT)
function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function createLiveKitToken({ apiKey, apiSecret, identity, name, roomName, isHost }) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(JSON.stringify({
    iss: apiKey,
    sub: identity,
    name,
    nbf: now - 10,
    exp: now + 6 * 3600,
    video: {
      room: roomName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      roomAdmin: !!isHost
    }
  }));
  const sig = crypto
    .createHmac('sha256', apiSecret)
    .update(`${header}.${payload}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${header}.${payload}.${sig}`;
}

app.get('/api/livekit-config', (req, res) => {
  const enabled = !!(
    process.env.LIVEKIT_URL &&
    process.env.LIVEKIT_API_KEY &&
    process.env.LIVEKIT_API_SECRET
  );
  res.json({
    enabled,
    url: enabled ? process.env.LIVEKIT_URL : null
  });
});

app.post('/api/livekit-token', (req, res) => {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) {
    return res.status(503).json({ error: 'LiveKit environment variables are not configured.' });
  }
  const { roomId, identity, name, isHost } = req.body || {};
  const cleanRoom = String(roomId || '').trim().toUpperCase();
  const cleanId = String(identity || `user-${Date.now()}`).trim().slice(0, 80);
  const cleanName = String(name || 'Participant').trim().slice(0, 60);
  if (!cleanRoom) {
    return res.status(400).json({ error: 'roomId is required.' });
  }
  const token = createLiveKitToken({
    apiKey,
    apiSecret,
    identity: cleanId,
    name: cleanName,
    roomName: cleanRoom,
    isHost: !!isHost
  });
  res.json({ url, token });
});

// REST API: Scheduled Meetings
app.get('/api/schedules', (req, res) => {
  const sorted = [...scheduledMeetings].sort((a, b) => new Date(a.dateTime) - new Date(b.dateTime));
  res.json({ schedules: sorted });
});

app.post('/api/schedules', (req, res) => {
  const { title, dateTime, durationMinutes, roomId, hostName, agenda } = req.body || {};
  const cleanTitle = String(title || '').trim().slice(0, 120);
  const cleanRoomId = String(roomId || '').trim().toUpperCase().slice(0, 20);
  if (!cleanTitle || !dateTime || !cleanRoomId) {
    return res.status(400).json({ error: 'Meeting topic, date/time, and meeting ID are required.' });
  }
  const entry = {
    id: `sch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: cleanTitle,
    dateTime: String(dateTime),
    durationMinutes: Number(durationMinutes) === 0 ? 0 : (Number(durationMinutes) || 60),
    roomId: cleanRoomId,
    hostName: String(hostName || 'Host').trim().slice(0, 60),
    agenda: String(agenda || '').trim().slice(0, 500),
    createdAt: new Date().toISOString()
  };
  scheduledMeetings.push(entry);
  saveSchedules();
  io.emit('schedules-updated', { schedules: [...scheduledMeetings].sort((a, b) => new Date(a.dateTime) - new Date(b.dateTime)) });
  res.status(201).json({ schedule: entry });
});

app.delete('/api/schedules/:id', (req, res) => {
  const before = scheduledMeetings.length;
  scheduledMeetings = scheduledMeetings.filter((s) => s.id !== req.params.id);
  if (scheduledMeetings.length !== before) {
    saveSchedules();
    io.emit('schedules-updated', { schedules: [...scheduledMeetings].sort((a, b) => new Date(a.dateTime) - new Date(b.dateTime)) });
  }
  res.json({ ok: true });
});

function getOrCreateRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      id: roomId,
      hostId: null,
      locked: false,
      waitingRoomEnabled: false,
      allowParticipantRecord: false,
      allowParticipantDownload: false,
      allowParticipantShare: false,
      createdAt: new Date().toISOString(),
      participants: new Map(), // socketId -> info
      waitingRoom: new Map(), // socketId -> pending participant info
      attendance: [], // array of attendance record objects
      chat: [] // array of chat messages
    });
  }
  return rooms.get(roomId);
}

function formatDuration(ms) {
  if (!ms || ms < 0) return '0s';
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

function csvEscape(val) {
  const str = String(val ?? '');
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function sanitizeAttendanceList(room) {
  return room.attendance.map((rec) => {
    const endTime = rec.leaveTime ? new Date(rec.leaveTime).getTime() : Date.now();
    const startTime = new Date(rec.joinTime).getTime();
    return {
      ...rec,
      durationMs: Math.max(0, endTime - startTime),
      durationFormatted: formatDuration(endTime - startTime)
    };
  });
}

// Lightweight attendance broadcast (excludes giant base64 snapshots so 100+ users never stall Socket.IO!)
function sanitizeAttendanceLite(room) {
  return room.attendance.map((rec) => {
    const endTime = rec.leaveTime ? new Date(rec.leaveTime).getTime() : Date.now();
    const startTime = new Date(rec.joinTime).getTime();
    return {
      recordId: rec.recordId,
      socketId: rec.socketId,
      name: rec.name,
      phone: rec.phone || '',
      role: rec.role,
      status: rec.status,
      joinTime: rec.joinTime,
      leaveTime: rec.leaveTime,
      hasSnapshot: !!rec.snapshot,
      snapshotUrl: rec.snapshot ? `/api/room/${encodeURIComponent(room.id)}/snapshot/${encodeURIComponent(rec.recordId)}` : '',
      durationMs: Math.max(0, endTime - startTime),
      durationFormatted: formatDuration(endTime - startTime)
    };
  });
}

// Debounced attendance broadcaster so 20-100 simultaneous joins emit ONE compact update
const attendanceBroadcastTimers = new Map();
function scheduleAttendanceBroadcast(roomId) {
  if (attendanceBroadcastTimers.has(roomId)) return;
  const t = setTimeout(() => {
    attendanceBroadcastTimers.delete(roomId);
    const room = rooms.get(roomId);
    if (!room) return;
    io.to(roomId).emit('attendance-updated', {
      attendance: sanitizeAttendanceLite(room)
    });
  }, 400);
  attendanceBroadcastTimers.set(roomId, t);
}

// REST API: Fetch a single participant snapshot image on demand (fast, cached!)
app.get('/api/room/:roomId/snapshot/:recordId', (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) return res.status(404).end();
  const rec = room.attendance.find((r) => r.recordId === req.params.recordId);
  if (!rec || !rec.snapshot) return res.status(404).end();
  const match = String(rec.snapshot).match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
  if (!match) return res.status(404).end();
  const buf = Buffer.from(match[2], 'base64');
  res.setHeader('Content-Type', match[1]);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(buf);
});

// REST API: Check GitHub for software updates
let APP_VERSION = '1.0.3';
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
  if (pkg && pkg.version) APP_VERSION = pkg.version;
} catch {}

app.get('/api/check-update', async (req, res) => {
  const repo = process.env.GITHUB_REPO || 'seumwrathchild-dot/Meeting-Tool';
  const fallbackRepo = 'serviceoperationmanager/WALMEET';
  const runningCommit = process.env.RENDER_GIT_COMMIT || '';

  async function fetchRepoCommit(r) {
    const resp = await fetch(`https://api.github.com/repos/${r}/commits/main`, {
      headers: {
        'User-Agent': 'WALMEET-Meeting-Tool',
        Accept: 'application/vnd.github+json'
      }
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return {
      repo: r,
      sha: data.sha || '',
      shortSha: (data.sha || '').slice(0, 7),
      message: (data.commit && data.commit.message) ? data.commit.message.split('\n')[0] : '',
      date: (data.commit && data.commit.committer && data.commit.committer.date) || '',
      url: `https://github.com/${r}`
    };
  }

  try {
    let latest = await fetchRepoCommit(repo);
    if (!latest && repo !== fallbackRepo) {
      latest = await fetchRepoCommit(fallbackRepo);
    }
    if (!latest) {
      return res.json({
        currentVersion: APP_VERSION,
        runningCommit: runningCommit.slice(0, 7),
        updateAvailable: false,
        latest: null,
        note: 'Could not reach GitHub repository yet.'
      });
    }
    const updateAvailable = !!(runningCommit && latest.sha && !latest.sha.startsWith(runningCommit) && !runningCommit.startsWith(latest.sha));
    res.json({
      currentVersion: APP_VERSION,
      runningCommit: runningCommit.slice(0, 7),
      updateAvailable,
      latest
    });
  } catch (err) {
    res.json({
      currentVersion: APP_VERSION,
      runningCommit: runningCommit.slice(0, 7),
      updateAvailable: false,
      latest: null,
      note: 'Update check unavailable offline.'
    });
  }
});

// REST API: Room summary
app.get('/api/rooms', (req, res) => {
  const summary = [];
  rooms.forEach((room) => {
    summary.push({
      roomId: room.id,
      activeParticipants: room.participants.size,
      totalAttendanceRecords: room.attendance.length,
      locked: room.locked,
      createdAt: room.createdAt
    });
  });
  res.json({ rooms: summary });
});

// REST API: Attendance JSON
app.get('/api/room/:roomId/attendance', (req, res) => {
  const room = rooms.get(req.params.roomId);
  if (!room) {
    return res.json({ roomId: req.params.roomId, attendance: [] });
  }
  res.json({
    roomId: room.id,
    createdAt: room.createdAt,
    attendance: sanitizeAttendanceList(room)
  });
});

// REST API: Download Attendance CSV (UTF-8 BOM for Bengali support in Excel/Sheets)
app.get('/api/room/:roomId/attendance.csv', (req, res) => {
  const roomId = req.params.roomId;
  const room = rooms.get(roomId);
  const records = room ? sanitizeAttendanceList(room) : [];

  const headers = [
    'SL',
    'Name',
    'Mobile Number',
    'Role',
    'Status',
    'Join Time',
    'Leave Time',
    'Duration',
    'Snapshot Captured'
  ];

  const rows = records.map((rec, idx) => [
    idx + 1,
    rec.name,
    rec.phone || '',
    rec.role,
    rec.status,
    new Date(rec.joinTime).toLocaleString('en-GB', { hour12: true }),
    rec.leaveTime ? new Date(rec.leaveTime).toLocaleString('en-GB', { hour12: true }) : 'In Meeting',
    rec.durationFormatted,
    rec.snapshot ? 'Yes' : 'No'
  ]);

  const csvContent = '\uFEFF' + [
    headers.map(csvEscape).join(','),
    ...rows.map((row) => row.map(csvEscape).join(','))
  ].join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="attendance-${roomId}.csv"`);
  res.send(csvContent);
});

// Socket.IO signaling & meeting state
io.on('connection', (socket) => {
  let currentRoomId = null;

  socket.on('join-room', ({ roomId, userName, phone, photo, isHost, micOn, camOn, snapshot }) => {
    const cleanRoomId = String(roomId || '').trim().toUpperCase();
    const cleanName = String(userName || 'Guest').trim().slice(0, 60);
    const cleanPhone = String(phone || '').trim().replace(/[^\d+\-\s]/g, '').slice(0, 20);
    const digitCount = cleanPhone.replace(/\D/g, '').length;
    if (!cleanRoomId) {
      socket.emit('join-error', { message: 'Please enter a valid Meeting ID.' });
      return;
    }
    if (digitCount < 10) {
      socket.emit('join-error', { message: 'Please enter a valid mobile number (at least 10-11 digits) to join.' });
      return;
    }

    const room = getOrCreateRoom(cleanRoomId);

    if (room.locked && !isHost) {
      socket.emit('join-error', { message: 'This meeting has been locked by the Host.' });
      return;
    }

    currentRoomId = cleanRoomId;
    socket.join(cleanRoomId);

    // Assign host if explicitly requested and no host yet, or first participant
    const assignedHost = (!room.hostId && (isHost || room.participants.size === 0));

    // If Waiting Room is enabled and user is NOT host, hold them in waiting room
    if (room.waitingRoomEnabled && !assignedHost) {
      const pendingUser = {
        id: socket.id,
        name: cleanName,
        phone: cleanPhone,
        photo: typeof photo === 'string' ? photo.slice(0, 120000) : '',
        micOn: micOn !== false,
        camOn: camOn !== false,
        snapshot: snapshot || null,
        requestedAt: new Date().toISOString()
      };
      room.waitingRoom.set(socket.id, pendingUser);
      socket.emit('waiting-room-entered', { roomId: cleanRoomId, name: cleanName });
      if (room.hostId) {
        io.to(room.hostId).emit('waiting-room-updated', {
          waitingRoom: Array.from(room.waitingRoom.values()),
          newApplicant: pendingUser
        });
      }
      return;
    }

    admitParticipantToRoom(socket, room, cleanRoomId, cleanName, cleanPhone, photo, assignedHost, micOn, camOn, snapshot);
  });

  function admitParticipantToRoom(targetSocket, room, cleanRoomId, cleanName, cleanPhone, photo, assignedHost, micOn, camOn, snapshot) {
    targetSocket.join(cleanRoomId);
    if (assignedHost) {
      room.hostId = targetSocket.id;
    }

    const joinTime = new Date().toISOString();

    // Deduplicate attendance record if same mobile number reconnects to the same room
    const existingRec = cleanPhone
      ? room.attendance.find((r) => r.phone === cleanPhone)
      : null;

    const recordId = existingRec ? existingRec.recordId : `${targetSocket.id}-${Date.now()}`;

    const participant = {
      id: targetSocket.id,
      recordId,
      name: cleanName,
      phone: cleanPhone,
      photo: typeof photo === 'string' ? photo.slice(0, 120000) : '',
      isHost: assignedHost,
      micOn: micOn !== false,
      camOn: camOn !== false,
      handRaised: false,
      isSharingScreen: false,
      joinTime: existingRec ? existingRec.joinTime : joinTime,
      snapshot: snapshot || (existingRec ? existingRec.snapshot : null)
    };

    room.participants.set(targetSocket.id, participant);

    if (existingRec) {
      existingRec.socketId = targetSocket.id;
      existingRec.name = cleanName;
      existingRec.role = assignedHost ? 'Host' : existingRec.role;
      existingRec.status = 'Present';
      existingRec.leaveTime = null;
      if (snapshot && !existingRec.snapshot) {
        existingRec.snapshot = snapshot;
      }
    } else {
      room.attendance.push({
        recordId,
        socketId: targetSocket.id,
        name: cleanName,
        phone: cleanPhone,
        role: assignedHost ? 'Host' : 'Participant',
        status: 'Present',
        joinTime,
        leaveTime: null,
        snapshot: snapshot || null
      });
    }

    // Send initial room state to the joining user (lightweight — no huge base64 dump!)
    targetSocket.emit('room-joined', {
      roomId: cleanRoomId,
      self: { ...participant, snapshot: null },
      locked: room.locked,
      waitingRoomEnabled: !!room.waitingRoomEnabled,
      waitingRoom: assignedHost ? Array.from(room.waitingRoom.values()).map((w) => ({ ...w, snapshot: null })) : [],
      allowParticipantRecord: !!room.allowParticipantRecord,
      allowParticipantDownload: !!room.allowParticipantDownload,
      allowParticipantShare: !!room.allowParticipantShare,
      participants: Array.from(room.participants.values())
        .filter((p) => p.id !== targetSocket.id)
        .map((p) => ({ ...p, snapshot: null })),
      chat: room.chat.slice(-100),
      attendance: sanitizeAttendanceLite(room)
    });

    // Notify everyone else in the room (compact payload)
    targetSocket.to(cleanRoomId).emit('user-joined', {
      participant: { ...participant, snapshot: null }
    });

    // Debounced lightweight attendance broadcast
    scheduleAttendanceBroadcast(cleanRoomId);
  }

  // Update snapshot (e.g. captured right after stream settles or retaken)
  socket.on('update-snapshot', ({ snapshot }) => {
    if (!currentRoomId || !snapshot) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;

    const participant = room.participants.get(socket.id);
    if (participant) {
      participant.snapshot = snapshot;
      const rec = room.attendance.find((r) => r.recordId === participant.recordId);
      if (rec) {
        rec.snapshot = snapshot;
      }
      scheduleAttendanceBroadcast(currentRoomId);
    }
  });

  // WebRTC Signaling
  socket.on('webrtc-offer', ({ to, offer }) => {
    io.to(to).emit('webrtc-offer', { from: socket.id, offer });
  });

  socket.on('webrtc-answer', ({ to, answer }) => {
    io.to(to).emit('webrtc-answer', { from: socket.id, answer });
  });

  socket.on('webrtc-ice-candidate', ({ to, candidate }) => {
    io.to(to).emit('webrtc-ice-candidate', { from: socket.id, candidate });
  });

  // Media / UI State toggles
  socket.on('toggle-state', ({ micOn, camOn, handRaised, isSharingScreen }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    const p = room.participants.get(socket.id);
    if (!p) return;

    if (typeof micOn === 'boolean') p.micOn = micOn;
    if (typeof camOn === 'boolean') p.camOn = camOn;
    if (typeof handRaised === 'boolean') p.handRaised = handRaised;
    if (typeof isSharingScreen === 'boolean') p.isSharingScreen = isSharingScreen;

    io.to(currentRoomId).emit('participant-updated', { participant: p });
  });

  // Emoji Reactions
  socket.on('send-reaction', ({ emoji }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    const p = room.participants.get(socket.id);
    io.to(currentRoomId).emit('reaction', {
      from: socket.id,
      name: p ? p.name : 'Guest',
      emoji: String(emoji || '👍').slice(0, 8)
    });
  });

  // Chat messages
  socket.on('chat-message', ({ text }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    const cleanText = String(text || '').trim().slice(0, 1000);
    if (!cleanText) return;

    const p = room.participants.get(socket.id);
    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      senderId: socket.id,
      senderName: p ? p.name : 'Guest',
      isHost: p ? p.isHost : false,
      text: cleanText,
      timestamp: new Date().toISOString()
    };
    room.chat.push(msg);
    if (room.chat.length > 500) room.chat.shift();

    io.to(currentRoomId).emit('chat-message', msg);
  });

  // Host Controls
  socket.on('host-mute-all', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    room.participants.forEach((p, id) => {
      if (id !== socket.id) {
        p.micOn = false;
      }
    });
    io.to(currentRoomId).emit('muted-by-host', { exceptId: socket.id });
    io.to(currentRoomId).emit('participants-sync', {
      participants: Array.from(room.participants.values())
    });
  });

  socket.on('host-cam-off-all', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    room.participants.forEach((p, id) => {
      if (id !== socket.id) {
        p.camOn = false;
      }
    });
    io.to(currentRoomId).emit('cam-off-by-host', { exceptId: socket.id });
    io.to(currentRoomId).emit('participants-sync', {
      participants: Array.from(room.participants.values())
    });
  });

  socket.on('host-toggle-lock', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    room.locked = !room.locked;
    io.to(currentRoomId).emit('room-lock-updated', { locked: room.locked });
  });

  socket.on('host-toggle-waiting-room', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    room.waitingRoomEnabled = !room.waitingRoomEnabled;
    io.to(currentRoomId).emit('waiting-room-toggle-updated', {
      waitingRoomEnabled: room.waitingRoomEnabled
    });
  });

  socket.on('host-admit-user', ({ targetId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    const pending = room.waitingRoom.get(targetId);
    const targetSocket = io.sockets.sockets.get(targetId);
    room.waitingRoom.delete(targetId);

    if (pending && targetSocket) {
      admitParticipantToRoom(
        targetSocket,
        room,
        currentRoomId,
        pending.name,
        pending.phone || '',
        pending.photo || '',
        false,
        pending.micOn,
        pending.camOn,
        pending.snapshot
      );
    }

    io.to(room.hostId).emit('waiting-room-updated', {
      waitingRoom: Array.from(room.waitingRoom.values())
    });
  });

  socket.on('host-admit-all', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    const list = Array.from(room.waitingRoom.values());
    room.waitingRoom.clear();

    list.forEach((pending) => {
      const targetSocket = io.sockets.sockets.get(pending.id);
      if (targetSocket) {
        admitParticipantToRoom(
          targetSocket,
          room,
          currentRoomId,
          pending.name,
          pending.phone || '',
          pending.photo || '',
          false,
          pending.micOn,
          pending.camOn,
          pending.snapshot
        );
      }
    });

    io.to(room.hostId).emit('waiting-room-updated', { waitingRoom: [] });
  });

  socket.on('host-deny-user', ({ targetId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    room.waitingRoom.delete(targetId);
    io.to(targetId).emit('waiting-room-denied', {
      message: 'The Host declined your request to join the meeting.'
    });
    io.to(room.hostId).emit('waiting-room-updated', {
      waitingRoom: Array.from(room.waitingRoom.values())
    });
  });

  socket.on('leave-waiting-room', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room) return;
    if (room.waitingRoom.delete(socket.id) && room.hostId) {
      io.to(room.hostId).emit('waiting-room-updated', {
        waitingRoom: Array.from(room.waitingRoom.values())
      });
    }
    currentRoomId = null;
  });

  socket.on('host-toggle-record-perm', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    room.allowParticipantRecord = !room.allowParticipantRecord;
    io.to(currentRoomId).emit('record-perm-updated', {
      allowParticipantRecord: room.allowParticipantRecord
    });
  });

  socket.on('host-toggle-download-perm', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    room.allowParticipantDownload = !room.allowParticipantDownload;
    io.to(currentRoomId).emit('download-perm-updated', {
      allowParticipantDownload: room.allowParticipantDownload
    });
  });

  socket.on('request-download-perm', ({ type }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.hostId) return;
    const p = room.participants.get(socket.id);
    if (!p) return;
    io.to(room.hostId).emit('download-perm-requested', {
      requesterId: socket.id,
      requesterName: p.name,
      fileType: type === 'pdf' ? 'PDF/Print' : 'CSV/Excel'
    });
  });

  socket.on('host-respond-download-perm', ({ targetId, allowed }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;
    io.to(targetId).emit('download-perm-response', { allowed: !!allowed });
  });

  socket.on('host-toggle-share-perm', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;
    room.allowParticipantShare = !room.allowParticipantShare;
    io.to(currentRoomId).emit('share-perm-updated', {
      allowParticipantShare: room.allowParticipantShare
    });
  });

  socket.on('request-share-perm', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || !room.hostId) return;
    const p = room.participants.get(socket.id);
    if (!p) return;
    io.to(room.hostId).emit('share-perm-requested', {
      requesterId: socket.id,
      requesterName: p.name
    });
  });

  socket.on('host-respond-share-perm', ({ targetId, allowed }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;
    io.to(targetId).emit('share-perm-response', { allowed: !!allowed });
  });

  socket.on('host-make-host', ({ targetId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id || targetId === socket.id) return;

    const oldHost = room.participants.get(socket.id);
    const newHost = room.participants.get(targetId);
    if (!newHost) return;

    if (oldHost) oldHost.isHost = false;
    newHost.isHost = true;
    room.hostId = targetId;

    io.to(currentRoomId).emit('participants-sync', {
      participants: Array.from(room.participants.values())
    });
    io.to(targetId).emit('promoted-to-host');
    io.to(socket.id).emit('demoted-from-host', { newHostName: newHost.name });
  });

  socket.on('host-mute-user', ({ targetId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id || targetId === socket.id) return;
    const target = room.participants.get(targetId);
    if (!target) return;
    target.micOn = false;
    io.to(targetId).emit('muted-single-by-host');
    io.to(currentRoomId).emit('participant-updated', { participant: target });
  });

  socket.on('host-request-unmute', ({ targetId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id || targetId === socket.id) return;
    io.to(targetId).emit('unmute-requested-by-host');
  });

  socket.on('host-remove-user', ({ targetId }) => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id || targetId === socket.id) return;

    io.to(targetId).emit('removed-by-host', {
      message: 'You have been removed from the meeting by the Host.'
    });
    const targetSocket = io.sockets.sockets.get(targetId);
    if (targetSocket) {
      handleLeave(targetSocket, currentRoomId);
      targetSocket.leave(currentRoomId);
    }
  });

  socket.on('host-end-meeting', () => {
    if (!currentRoomId) return;
    const room = rooms.get(currentRoomId);
    if (!room || room.hostId !== socket.id) return;

    const endTime = new Date().toISOString();
    room.attendance.forEach((rec) => {
      if (rec.status === 'Present' && !rec.leaveTime) {
        rec.status = 'Left';
        rec.leaveTime = endTime;
      }
    });

    // Notify everyone in room and waiting room that meeting ended
    io.to(currentRoomId).emit('meeting-ended-by-host', {
      message: 'The Host has ended the meeting for everyone.'
    });

    room.waitingRoom.forEach((_, wid) => {
      io.to(wid).emit('waiting-room-denied', {
        message: 'The Host has ended the meeting.'
      });
    });

    const memberIds = Array.from(room.participants.keys());
    memberIds.forEach((sid) => {
      const s = io.sockets.sockets.get(sid);
      if (s) s.leave(currentRoomId);
    });
    room.participants.clear();
    room.waitingRoom.clear();
    room.hostId = null;
    currentRoomId = null;
  });

  function handleLeave(leavingSocket, roomId) {
    if (!roomId) return;
    const room = rooms.get(roomId);
    if (!room) return;

    if (room.waitingRoom.delete(leavingSocket.id) && room.hostId) {
      io.to(room.hostId).emit('waiting-room-updated', {
        waitingRoom: Array.from(room.waitingRoom.values())
      });
    }

    const p = room.participants.get(leavingSocket.id);
    if (!p) return;

    const leaveTime = new Date().toISOString();
    const rec = room.attendance.find((r) => r.recordId === p.recordId);
    if (rec) {
      rec.status = 'Left';
      rec.leaveTime = leaveTime;
    }

    room.participants.delete(leavingSocket.id);

    // Reassign host if host left and others remain
    if (room.hostId === leavingSocket.id) {
      const next = room.participants.values().next().value;
      if (next) {
        room.hostId = next.id;
        next.isHost = true;
        io.to(roomId).emit('participant-updated', { participant: next });
        io.to(next.id).emit('promoted-to-host');
      } else {
        room.hostId = null;
      }
    }

    leavingSocket.to(roomId).emit('user-left', {
      socketId: leavingSocket.id,
      name: p.name
    });

    scheduleAttendanceBroadcast(roomId);
  }

  socket.on('leave-room', () => {
    if (currentRoomId) {
      handleLeave(socket, currentRoomId);
      socket.leave(currentRoomId);
      currentRoomId = null;
    }
  });

  socket.on('disconnect', () => {
    if (currentRoomId) {
      handleLeave(socket, currentRoomId);
      currentRoomId = null;
    }
  });
});

// Fallback route to index.html for shareable meeting links
app.get('/meeting/:roomId', (req, res) => {
  res.sendFile(path.join(staticDir, 'index.html'));
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n========================================`);
  console.log(`  WALMEET Server Running!`);
  console.log(`  Local:   http://localhost:${PORT}`);
  console.log(`========================================\n`);
});
