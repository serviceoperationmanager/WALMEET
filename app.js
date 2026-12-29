/* WALMEET Client Application
 * Features: WebRTC video/audio, screen share, recording, chat, reactions,
 *           host controls, automatic join snapshot, and attendance sheet export.
 */

const socket = io();

// App State
const state = {
  roomId: '',
  userName: '',
  isHost: false,
  locked: false,
  waitingRoomEnabled: false,
  waitingRoom: [],
  allowParticipantRecord: false,
  allowParticipantDownload: false,
  allowParticipantShare: false,
  downloadApprovedForMe: false,
  shareApprovedForMe: false,
  micOn: true,
  camOn: true,
  handRaised: false,
  isSharingScreen: false,
  isRecording: false,
  viewMode: 'grid', // 'grid' | 'speaker'
  activeTab: 'attendance',
  attSubView: 'list', // 'list' | 'gallery'
  unreadChat: 0,
  localStream: null,
  screenStream: null,
  peers: new Map(), // socketId -> RTCPeerConnection
  participants: new Map(), // socketId -> participant object
  attendance: [],
  chat: [],
  meetingStartTime: null,
  timerInterval: null,
  mediaRecorder: null,
  recordedChunks: [],
  livekitRoom: null,
  usingLiveKit: false,
  serverHasLiveKit: null
};

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    { urls: 'stun:stun.relay.metered.ca:80' },
    {
      urls: 'turn:openrelay.metered.ca:80',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    },
    {
      urls: 'turn:openrelay.metered.ca:443?transport=tcp',
      username: 'openrelayproject',
      credential: 'openrelayproject'
    }
  ],
  iceCandidatePoolSize: 10
};

// Queue ICE candidates arriving before remoteDescription is set
const pendingCandidates = new Map();

// DOM References
const $ = (id) => document.getElementById(id);

const els = {
  lobbyView: $('lobbyView'),
  meetingView: $('meetingView'),
  previewVideo: $('previewVideo'),
  previewAvatarFallback: $('previewAvatarFallback'),
  previewAvatarLetter: $('previewAvatarLetter'),
  previewFallbackText: $('previewFallbackText'),
  previewMicBtn: $('previewMicBtn'),
  previewCamBtn: $('previewCamBtn'),
  userNameInput: $('userNameInput'),
  userPhoneInput: $('userPhoneInput'),
  userEmpIdInput: $('userEmpIdInput'),
  roomIdInput: $('roomIdInput'),
  generateRoomBtn: $('generateRoomBtn'),
  hostCheckbox: $('hostCheckbox'),
  joinBtn: $('joinBtn'),
  lobbyError: $('lobbyError'),

  activeRoomIdDisplay: $('activeRoomIdDisplay'),
  copyInviteBtn: $('copyInviteBtn'),
  meetingTimer: $('meetingTimer'),
  recordingBadge: $('recordingBadge'),
  lockBadge: $('lockBadge'),
  toggleViewBtn: $('toggleViewBtn'),
  viewModeLabel: $('viewModeLabel'),
  topAttendanceBtn: $('topAttendanceBtn'),
  attendanceCountTop: $('attendanceCountTop'),

  videoStage: $('videoStage'),
  videoGrid: $('videoGrid'),
  reactionOverlay: $('reactionOverlay'),
  sidePanel: $('sidePanel'),
  closeSidePanelBtn: $('closeSidePanelBtn'),

  participantsCountTab: $('participantsCountTab'),
  participantsCountBar: $('participantsCountBar'),
  chatUnreadBadge: $('chatUnreadBadge'),

  statTotal: $('statTotal'),
  statPresent: $('statPresent'),
  statLeft: $('statLeft'),
  downloadCsvBtn: $('downloadCsvBtn'),
  printReportBtn: $('printReportBtn'),
  retakeSnapshotBtn: $('retakeSnapshotBtn'),
  attListViewBtn: $('attListViewBtn'),
  attGalleryViewBtn: $('attGalleryViewBtn'),
  attendanceListContainer: $('attendanceListContainer'),
  snapshotGalleryContainer: $('snapshotGalleryContainer'),

  hostControlsBar: $('hostControlsBar'),
  muteAllBtn: $('muteAllBtn'),
  toggleLockBtn: $('toggleLockBtn'),
  participantsListContainer: $('participantsListContainer'),

  chatMessages: $('chatMessages'),
  chatForm: $('chatForm'),
  chatInput: $('chatInput'),

  micBtn: $('micBtn'),
  camBtn: $('camBtn'),
  shareBtn: $('shareBtn'),
  recordBtn: $('recordBtn'),
  handBtn: $('handBtn'),
  reactionBtn: $('reactionBtn'),
  reactionMenu: $('reactionMenu'),
  participantsBtn: $('participantsBtn'),
  chatBtn: $('chatBtn'),
  attendanceBtn: $('attendanceBtn'),
  leaveBtn: $('leaveBtn'),
  endMeetingBtn: $('endMeetingBtn'),

  snapshotModal: $('snapshotModal'),
  closeSnapshotModal: $('closeSnapshotModal'),
  modalSnapshotImg: $('modalSnapshotImg'),
  modalSnapshotName: $('modalSnapshotName'),
  modalSnapshotTime: $('modalSnapshotTime'),
  downloadSnapshotLink: $('downloadSnapshotLink'),

  snapshotCanvas: $('snapshotCanvas'),
  toastContainer: $('toastContainer')
};

// Utility Functions
function generateRoomId() {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `MTG-${num}`;
}

function getInitial(name) {
  const trimmed = String(name || 'G').trim();
  return trimmed ? trimmed[0].toUpperCase() : 'G';
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = String(str ?? '');
  return div.innerHTML;
}

function formatTime(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  } catch {
    return new Date(iso).toLocaleTimeString();
  }
}

function formatDateTime(iso) {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('en-GB', { hour12: true });
}

function showToast(message) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = message;
  els.toastContainer.appendChild(toast);
  setTimeout(() => toast.remove(), 3300);
}

function showLobbyError(msg) {
  els.lobbyError.textContent = msg;
  els.lobbyError.classList.remove('hidden');
}

function hideLobbyError() {
  els.lobbyError.classList.add('hidden');
}

// Initialize Lobby from URL path (/meeting/MTG-1234) or query param
function initLobby() {
  const pathMatch = window.location.pathname.match(/\/meeting\/([^/]+)/i);
  const urlParams = new URLSearchParams(window.location.search);
  const urlRoom = (pathMatch && pathMatch[1]) || urlParams.get('room');

  els.roomIdInput.value = urlRoom ? urlRoom.toUpperCase() : generateRoomId();
  if (urlRoom) {
    els.hostCheckbox.checked = false;
    els.roomIdInput.readOnly = true;
    document.body.classList.add('invite-guest-mode');
  } else {
    els.roomIdInput.readOnly = false;
    document.body.classList.remove('invite-guest-mode');
  }

  const savedName = localStorage.getItem('walmeet_name');
  if (savedName) {
    els.userNameInput.value = savedName;
    els.previewAvatarLetter.textContent = getInitial(savedName);
  }
  const savedPhone = localStorage.getItem('walmeet_phone');
  if (savedPhone && els.userPhoneInput) {
    els.userPhoneInput.value = savedPhone;
  }
  const savedEmpId = localStorage.getItem('walmeet_emp_id');
  if (savedEmpId && els.userEmpIdInput) {
    els.userEmpIdInput.value = savedEmpId;
  }

  startPreviewMedia();
}

async function startPreviewMedia() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    els.previewFallbackText.textContent = 'Camera is not supported in this browser (HTTPS may be required).';
    els.previewAvatarFallback.classList.remove('hidden');
    state.camOn = false;
    state.micOn = false;
    syncMediaButtons();
    return;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
    state.localStream = stream;
    els.previewVideo.srcObject = stream;
    els.previewAvatarFallback.classList.add('hidden');
    state.camOn = true;
    state.micOn = true;
  } catch (err) {
    // Fallback to audio-only if camera fails
    try {
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.localStream = audioStream;
      state.camOn = false;
      state.micOn = true;
      els.previewFallbackText.textContent = 'Camera not found (Audio only enabled)';
      els.previewAvatarFallback.classList.remove('hidden');
    } catch {
      state.camOn = false;
      state.micOn = false;
      els.previewFallbackText.textContent = 'Camera/Mic access denied (You can still join in demo mode)';
      els.previewAvatarFallback.classList.remove('hidden');
    }
  }
  syncMediaButtons();
}

function syncMediaButtons() {
  els.previewMicBtn.classList.toggle('off', !state.micOn);
  els.previewCamBtn.classList.toggle('off', !state.camOn);
  els.micBtn.classList.toggle('off', !state.micOn);
  els.camBtn.classList.toggle('off', !state.camOn);
  els.micBtn.querySelector('.ctrl-label').textContent = state.micOn ? 'Mic' : 'Mute';
  els.camBtn.querySelector('.ctrl-label').textContent = state.camOn ? 'Camera' : 'Off';

  if (els.lobbyView && !els.lobbyView.classList.contains('hidden')) {
    const hasVideo = state.localStream && state.localStream.getVideoTracks().length > 0 && state.camOn;
    els.previewAvatarFallback.classList.toggle('hidden', !!hasVideo);
  }
}

function toggleMic() {
  state.micOn = !state.micOn;
  if (state.localStream) {
    state.localStream.getAudioTracks().forEach((t) => { t.enabled = state.micOn; });
  }
  if (state.usingLiveKit && state.livekitRoom) {
    state.livekitRoom.localParticipant.setMicrophoneEnabled(state.micOn).catch(() => {});
  }
  syncMediaButtons();
  updateLocalTileState();
  if (state.roomId) {
    socket.emit('toggle-state', { micOn: state.micOn });
  }
}

function toggleCam() {
  state.camOn = !state.camOn;
  if (state.localStream) {
    state.localStream.getVideoTracks().forEach((t) => { t.enabled = state.camOn; });
  }
  if (state.usingLiveKit && state.livekitRoom) {
    state.livekitRoom.localParticipant.setCameraEnabled(state.camOn).catch(() => {});
  }
  syncMediaButtons();
  updateLocalTileState();
  if (state.roomId) {
    socket.emit('toggle-state', { camOn: state.camOn });
  }
}

// ========== AUTOMATIC JOIN SNAPSHOT ==========
function captureSnapshot(videoEl, userName, roomId) {
  const canvas = els.snapshotCanvas;
  const ctx = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  const hasLiveVideo =
    videoEl &&
    videoEl.readyState >= 2 &&
    videoEl.videoWidth > 0 &&
    state.camOn;

  if (hasLiveVideo) {
    // Draw mirrored webcam frame centered
    ctx.save();
    ctx.translate(w, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(videoEl, 0, 0, w, h);
    ctx.restore();
  } else {
    // Generate clean avatar snapshot when camera is off/unavailable
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#1e3a8a');
    grad.addColorStop(1, '#0f172a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(w / 2, h / 2 - 20, 86, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 84px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getInitial(userName), w / 2, h / 2 - 18);

    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.font = '600 20px Inter, sans-serif';
    ctx.fillText('Camera Off / Unavailable', w / 2, h / 2 + 100);
  }

  // Watermark bottom bar
  ctx.fillStyle = 'rgba(7, 10, 18, 0.78)';
  ctx.fillRect(0, h - 62, w, 62);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px Inter, sans-serif';
  ctx.fillText(`${userName || 'Guest'}`, 18, h - 34);

  ctx.fillStyle = '#93c5fd';
  ctx.font = '500 14px Inter, sans-serif';
  const nowStr = new Date().toLocaleString('en-GB', { hour12: true });
  ctx.fillText(`Meeting: ${roomId}  •  Snapshot: ${nowStr}`, 18, h - 13);

  // Badge top-right
  ctx.fillStyle = 'rgba(16, 185, 129, 0.9)';
  ctx.fillRect(w - 138, 14, 124, 28);
  ctx.fillStyle = '#052e16';
  ctx.font = 'bold 12px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('JOIN SNAPSHOT', w - 76, 32);

  return canvas.toDataURL('image/jpeg', 0.48);
}

// ========== JOIN / LEAVE MEETING ==========
function joinMeeting() {
  const userName = els.userNameInput.value.trim();
  const phone = els.userPhoneInput ? els.userPhoneInput.value.trim() : '';
  const employeeId = els.userEmpIdInput ? els.userEmpIdInput.value.trim().toUpperCase() : '';
  const profileEmail = (typeof userProfile !== 'undefined' && userProfile.contact && userProfile.contact.includes('@'))
    ? userProfile.contact.trim()
    : '';
  const phoneDigits = phone.replace(/\D/g, '');
  const roomId = (els.roomIdInput.value.trim() || generateRoomId()).toUpperCase();

  if (!userName) {
    showLobbyError('Please enter your name.');
    els.userNameInput.focus();
    return;
  }

  if (phoneDigits.length < 10) {
    showLobbyError('Please enter a valid mobile number (at least 10-11 digits) to join.');
    if (els.userPhoneInput) els.userPhoneInput.focus();
    return;
  }

  hideLobbyError();
  localStorage.setItem('walmeet_name', userName);
  localStorage.setItem('walmeet_phone', phone);
  if (employeeId) localStorage.setItem('walmeet_emp_id', employeeId);

  state.userName = userName;
  state.roomId = roomId;

  // Capture automatic join snapshot immediately
  const snapshot = captureSnapshot(els.previewVideo, userName, roomId);

  socket.emit('join-room', {
    roomId,
    userName,
    employeeId,
    email: profileEmail,
    phone,
    photo: (typeof userProfile !== 'undefined' && userProfile.photo) ? userProfile.photo : '',
    isHost: els.hostCheckbox.checked,
    micOn: state.micOn,
    camOn: state.camOn,
    snapshot
  });
}

state.meetingDurationMinutes = 0; // 0 = Unlimited

function formatTimerSec(sec) {
  const abs = Math.max(0, Math.floor(Math.abs(sec)));
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = abs % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function getScheduledDurationForRoom(roomId) {
  if (typeof schedulesData !== 'undefined' && Array.isArray(schedulesData)) {
    const match = schedulesData.find((s) => String(s.roomId || '').toUpperCase() === String(roomId || '').toUpperCase());
    if (match) {
      const dm = Number(match.durationMinutes);
      return Number.isFinite(dm) ? dm : 0;
    }
  }
  return 0;
}

function startMeetingTimer() {
  state.meetingStartTime = Date.now();
  state.meetingDurationMinutes = getScheduledDurationForRoom(state.roomId);
  clearInterval(state.timerInterval);

  const remEl = $('meetingRemainingTimer');
  const tick = () => {
    const elapsed = Math.floor((Date.now() - state.meetingStartTime) / 1000);
    els.meetingTimer.textContent = `⏱ ${formatTimerSec(elapsed)}`;

    if (remEl) {
      remEl.classList.remove('warn', 'danger');
      if (!state.meetingDurationMinutes || state.meetingDurationMinutes <= 0) {
        remEl.textContent = '∞ Unlimited';
        return;
      }
      const totalSec = state.meetingDurationMinutes * 60;
      const remaining = totalSec - elapsed;
      if (remaining > 0) {
        remEl.textContent = `⏳ ${formatTimerSec(remaining)} left`;
        if (remaining <= 60) remEl.classList.add('danger');
        else if (remaining <= 300) remEl.classList.add('warn');
      } else {
        remEl.textContent = `⚠ Overtime +${formatTimerSec(Math.abs(remaining))}`;
        remEl.classList.add('danger');
      }
    }
  };
  tick();
  state.timerInterval = setInterval(tick, 1000);
}

const remTimerEl = $('meetingRemainingTimer');
if (remTimerEl) {
  remTimerEl.addEventListener('click', () => {
    const val = window.prompt('Set meeting duration in minutes (0 = Unlimited):', String(state.meetingDurationMinutes || 0));
    if (val === null) return;
    const num = Number(val);
    if (Number.isFinite(num) && num >= 0 && num <= 1440) {
      state.meetingDurationMinutes = Math.round(num);
      showToast(state.meetingDurationMinutes === 0 ? 'Meeting time set to ∞ Unlimited.' : `Meeting duration set to ${state.meetingDurationMinutes} minutes.`);
    }
  });
}

function leaveMeeting() {
  if (state.isRecording) stopRecording();
  if (state.isSharingScreen) stopScreenShare();

  socket.emit('leave-room');
  clearInterval(state.timerInterval);

  if (state.livekitRoom) {
    try { state.livekitRoom.disconnect(); } catch {}
    state.livekitRoom = null;
  }
  state.usingLiveKit = false;

  state.peers.forEach((pc) => pc.close());
  state.peers.clear();
  pendingCandidates.clear();
  document.querySelectorAll('audio[id^="audio-"]').forEach((el) => el.remove());
  state.participants.clear();
  state.attendance = [];
  state.chat = [];
  state.unreadChat = 0;
  state.roomId = '';

  els.videoGrid.innerHTML = '';
  els.chatMessages.innerHTML = '';
  els.meetingView.classList.add('hidden');
  els.lobbyView.classList.remove('hidden');

  if (state.localStream) {
    els.previewVideo.srcObject = state.localStream;
  }
  showToast('You have left the meeting.');
}

// ========== VIDEO TILES & GRID ==========
let currentGalleryPage = 1;

function getPageSize() {
  return window.innerWidth <= 900 ? 4 : 12;
}

function applyGalleryPagination() {
  const tiles = Array.from(els.videoGrid.children);
  const total = tiles.length;
  const pageSize = getPageSize();
  const isSharing = els.videoStage.classList.contains('screen-share-mode');

  let bar = document.getElementById('gridPageBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'gridPageBar';
    bar.className = 'grid-page-bar hidden';
    bar.innerHTML = `
      <button type="button" id="gridPrevPageBtn" class="grid-page-btn" title="Previous Page">‹</button>
      <span id="gridPageInfo" class="grid-page-info">1 / 1</span>
      <button type="button" id="gridNextPageBtn" class="grid-page-btn" title="Next Page">›</button>
    `;
    els.videoStage.appendChild(bar);
    document.getElementById('gridPrevPageBtn').addEventListener('click', () => {
      if (currentGalleryPage > 1) {
        currentGalleryPage--;
        applyGalleryPagination();
      }
    });
    document.getElementById('gridNextPageBtn').addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(els.videoGrid.children.length / getPageSize()));
      if (currentGalleryPage < totalPages) {
        currentGalleryPage++;
        applyGalleryPagination();
      }
    });
  }

  if (isSharing || total <= pageSize) {
    currentGalleryPage = 1;
    tiles.forEach((t) => t.classList.remove('page-hidden'));
    bar.classList.add('hidden');
    return;
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (currentGalleryPage > totalPages) currentGalleryPage = totalPages;
  if (currentGalleryPage < 1) currentGalleryPage = 1;

  const startIdx = (currentGalleryPage - 1) * pageSize;
  const endIdx = startIdx + pageSize;

  tiles.forEach((tile, idx) => {
    tile.classList.toggle('page-hidden', idx < startIdx || idx >= endIdx);
  });

  bar.classList.remove('hidden');
  document.getElementById('gridPageInfo').textContent = `Page ${currentGalleryPage} / ${totalPages} (${total})`;
  document.getElementById('gridPrevPageBtn').disabled = currentGalleryPage <= 1;
  document.getElementById('gridNextPageBtn').disabled = currentGalleryPage >= totalPages;
}

window.addEventListener('resize', () => {
  if (state.roomId) applyGalleryPagination();
});

function updateGridLayoutClass() {
  const visibleCount = Math.min(els.videoGrid.children.length, getPageSize());
  els.videoGrid.classList.remove('count-1', 'count-2', 'count-3', 'count-4', 'count-many');
  if (visibleCount <= 1) els.videoGrid.classList.add('count-1');
  else if (visibleCount === 2) els.videoGrid.classList.add('count-2');
  else if (visibleCount === 3) els.videoGrid.classList.add('count-3');
  else if (visibleCount === 4) els.videoGrid.classList.add('count-4');
  else els.videoGrid.classList.add('count-many');
  syncScreenShareSpotlight();
  applyGalleryPagination();
}

function syncScreenShareSpotlight() {
  const participantsArr = Array.from(state.participants.values());
  const sharer = participantsArr.find((p) => p.isSharingScreen);

  // Remove old banner if present
  const oldBanner = document.getElementById('screenShareBanner');
  if (oldBanner) oldBanner.remove();

  // Clear .is-sharing flags
  document.querySelectorAll('.video-tile.is-sharing').forEach((el) => el.classList.remove('is-sharing'));

  if (!sharer) {
    els.videoStage.classList.remove('screen-share-mode');
    return;
  }

  const sharerTile = document.getElementById(`tile-${sharer.id}`);
  if (!sharerTile) {
    els.videoStage.classList.remove('screen-share-mode');
    return;
  }

  els.videoStage.classList.add('screen-share-mode');
  sharerTile.classList.add('is-sharing');

  const banner = document.createElement('div');
  banner.id = 'screenShareBanner';
  banner.className = 'screen-share-banner';
  banner.innerHTML = `
    <span>🖥️ ${escapeHtml(sharer.name)}${sharer.id === socket.id ? ' (You)' : ''} is sharing their screen</span>
    <div class="banner-actions">
      <button type="button" id="toggleShareFullscreenBtn" class="btn-secondary sm" style="padding:4px 10px;font-size:0.74rem;">⛶ Fullscreen</button>
    </div>
  `;
  els.videoStage.prepend(banner);

  const fsBtn = document.getElementById('toggleShareFullscreenBtn');
  if (fsBtn) {
    fsBtn.addEventListener('click', () => {
      if (!document.fullscreenElement) {
        if (sharerTile.requestFullscreen) sharerTile.requestFullscreen().catch(() => {});
      } else {
        if (document.exitFullscreen) document.exitFullscreen().catch(() => {});
      }
    });
  }
}

function createOrGetVideoTile(participant, isLocal = false) {
  let tile = document.getElementById(`tile-${participant.id}`);
  if (tile) return tile;

  tile = document.createElement('div');
  tile.id = `tile-${participant.id}`;
  tile.className = `video-tile ${isLocal ? 'local' : ''}`;

  tile.innerHTML = `
    <video autoplay playsinline ${isLocal ? 'muted' : ''}></video>
    ${isLocal ? '' : '<div class="conn-status-pill">🟡 Connecting...</div>'}
    ${!isLocal ? `<button type="button" class="tile-remove-btn ${state.isHost ? '' : 'hidden'}" data-id="${escapeHtml(participant.id)}" title="Remove participant">🚫 Remove</button>` : ''}
    <div class="tile-fallback ${participant.camOn ? 'hidden' : ''}">
      <div class="avatar-circle lg">${participant.photo ? `<img class="avatar-photo" src="${participant.photo}" alt="${escapeHtml(participant.name)}" />` : escapeHtml(getInitial(participant.name))}</div>
      <span>${escapeHtml(participant.name)}</span>
    </div>
    <div class="tile-hand-badge ${participant.handRaised ? '' : 'hidden'}">✋ Hand Raised</div>
    <div class="tile-name-bar">
      <div class="tile-name-pill">
        <span class="tile-name-text">${escapeHtml(participant.name)}${isLocal ? ' (You)' : ''}</span>
        ${participant.isHost ? '<span class="host-tag">HOST</span>' : ''}
      </div>
      <div class="tile-status-icons">
        <span class="status-chip mic-chip ${participant.micOn ? '' : 'muted'}">${participant.micOn ? '🎤' : '🔇'}</span>
      </div>
    </div>
  `;

  if (isLocal) {
    els.videoGrid.prepend(tile);
  } else {
    els.videoGrid.appendChild(tile);
    const removeBtn = tile.querySelector('.tile-remove-btn');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pName = participant.name || 'this participant';
        if (confirm(`Are you sure you want to remove ${pName} from the meeting?`)) {
          socket.emit('host-remove-user', { targetId: participant.id });
        }
      });
    }
  }
  updateGridLayoutClass();
  return tile;
}

function updateTileState(participant) {
  const tile = document.getElementById(`tile-${participant.id}`);
  if (!tile) return;

  const fallback = tile.querySelector('.tile-fallback');
  const handBadge = tile.querySelector('.tile-hand-badge');
  const micChip = tile.querySelector('.mic-chip');
  const namePill = tile.querySelector('.tile-name-pill');

  if (fallback) fallback.classList.toggle('hidden', participant.camOn || participant.isSharingScreen);
  if (handBadge) handBadge.classList.toggle('hidden', !participant.handRaised);
  if (micChip) {
    micChip.classList.toggle('muted', !participant.micOn);
    micChip.textContent = participant.micOn ? '🎤' : '🔇';
  }
  if (namePill) {
    const isLocal = participant.id === socket.id;
    namePill.innerHTML = `
      <span class="tile-name-text">${escapeHtml(participant.name)}${isLocal ? ' (You)' : ''}</span>
      ${participant.isHost ? '<span class="host-tag">HOST</span>' : ''}
    `;
  }
  syncScreenShareSpotlight();
}

function updateLocalTileState() {
  const self = state.participants.get(socket.id);
  if (!self) return;
  self.micOn = state.micOn;
  self.camOn = state.camOn;
  self.handRaised = state.handRaised;
  self.isSharingScreen = state.isSharingScreen;
  updateTileState(self);
}

function removeVideoTile(socketId) {
  const tile = document.getElementById(`tile-${socketId}`);
  if (tile) tile.remove();
  updateGridLayoutClass();
}

// ========== WEBRTC PEER CONNECTIONS ==========
async function createPeerConnection(remoteId, isInitiator) {
  if (state.peers.has(remoteId)) {
    return state.peers.get(remoteId);
  }

  const pc = new RTCPeerConnection(ICE_CONFIG);
  state.peers.set(remoteId, pc);

  // Add local tracks (or active screen share track)
  if (state.localStream) {
    state.localStream.getTracks().forEach((track) => {
      pc.addTrack(track, state.localStream);
    });
  }

  if (state.screenStream) {
    const screenTrack = state.screenStream.getVideoTracks()[0];
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender && screenTrack) {
      sender.replaceTrack(screenTrack).catch(() => {});
    }
  }

  pc.onicecandidate = (e) => {
    if (e.candidate) {
      socket.emit('webrtc-ice-candidate', { to: remoteId, candidate: e.candidate });
    }
  };

  function setConnBadge(text, cls) {
    const tile = document.getElementById(`tile-${remoteId}`);
    if (!tile) return;
    const pill = tile.querySelector('.conn-status-pill');
    if (!pill) return;
    pill.textContent = text;
    pill.className = `conn-status-pill ${cls || ''}`;
  }

  pc.onconnectionstatechange = async () => {
    const st = pc.connectionState;
    if (st === 'connected') {
      setConnBadge('🟢 Live', 'connected');
    } else if (st === 'connecting') {
      setConnBadge('🟡 Connecting...', '');
    } else if (st === 'failed' || st === 'disconnected') {
      setConnBadge('🔴 Reconnecting...', 'failed');
      // Try automatic ICE restart once if initiated
      try {
        if (typeof pc.restartIce === 'function') pc.restartIce();
        if (isInitiator && pc.signalingState === 'stable') {
          const offer = await pc.createOffer({
            iceRestart: true,
            offerToReceiveAudio: true,
            offerToReceiveVideo: true
          });
          await pc.setLocalDescription(offer);
          socket.emit('webrtc-offer', { to: remoteId, offer });
        }
      } catch (err) {
        console.warn('ICE restart error:', err);
      }
    }
  };

  pc.ontrack = (e) => {
    const remoteParticipant = state.participants.get(remoteId);
    if (!remoteParticipant) return;
    const tile = createOrGetVideoTile(remoteParticipant, false);
    const stream = (e.streams && e.streams[0]) ? e.streams[0] : new MediaStream([e.track]);

    const video = tile.querySelector('video');
    if (video) {
      video.muted = false;
      video.volume = 1.0;
      if (video.srcObject !== stream) {
        video.srcObject = stream;
      }
      video.play().catch(() => {
        showToast('Tap anywhere on the screen to unmute audio.');
      });
    }
    setConnBadge('🟢 Live', 'connected');

    // Dedicated hidden audio element guarantees sound even when camera is off / mobile WebView
    if (e.track.kind === 'audio') {
      let audioEl = document.getElementById(`audio-${remoteId}`);
      if (!audioEl) {
        audioEl = document.createElement('audio');
        audioEl.id = `audio-${remoteId}`;
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        audioEl.controls = false;
        audioEl.style.display = 'none';
        document.body.appendChild(audioEl);
      }
      audioEl.muted = false;
      audioEl.volume = 1.0;
      if (audioEl.srcObject !== stream) {
        audioEl.srcObject = stream;
      }
      audioEl.play().catch(() => {});
    }
  };

  if (isInitiator) {
    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: true
      });
      await pc.setLocalDescription(offer);
      socket.emit('webrtc-offer', { to: remoteId, offer });
    } catch (err) {
      console.warn('Offer error:', err);
    }
  }

  return pc;
}

// Unlock audio autoplay on first user tap/click (Android, iOS & Desktop browsers)
document.addEventListener('click', () => {
  if (state.livekitRoom && typeof state.livekitRoom.startAudio === 'function') {
    state.livekitRoom.startAudio().catch(() => {});
  }
  document.querySelectorAll('audio, .video-tile:not(.local) video').forEach((el) => {
    if (el.paused && el.srcObject) {
      el.muted = false;
      el.play().catch(() => {});
    }
  });
}, { passive: true });

// ========== SCREEN SHARING ==========
async function toggleScreenShare() {
  if (state.isSharingScreen) {
    stopScreenShare();
    return;
  }

  if (!state.isHost && !state.allowParticipantShare && !state.shareApprovedForMe) {
    if (confirm('Only the Host can share screen directly.\nSend a screen share permission request to the Host?')) {
      socket.emit('request-share-perm');
      showToast('Screen share permission request sent to the Host...');
    }
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
    showToast('Screen sharing is not supported on this device or browser.');
    return;
  }

  try {
    const screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    state.screenStream = screenStream;
    state.isSharingScreen = true;

    const screenTrack = screenStream.getVideoTracks()[0];
    screenTrack.onended = () => stopScreenShare();

    // Replace outgoing video track for all P2P peers
    state.peers.forEach((pc) => {
      const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) sender.replaceTrack(screenTrack).catch(() => {});
    });

    // Also publish screen share track via LiveKit SFU if active
    if (state.usingLiveKit && state.livekitRoom && window.LivekitClient) {
      state.livekitRoom.localParticipant
        .publishTrack(screenTrack, { source: window.LivekitClient.Track.Source.ScreenShare })
        .catch(() => {});
    }

    // Show screen locally
    const localTile = document.getElementById(`tile-${socket.id}`);
    if (localTile) {
      const video = localTile.querySelector('video');
      video.srcObject = screenStream;
      video.classList.add('screen-video');
    }

    els.shareBtn.classList.add('active-accent');
    els.shareBtn.querySelector('.ctrl-label').textContent = 'Stop Share';
    updateLocalTileState();
    socket.emit('toggle-state', { isSharingScreen: true });
    showToast('Screen sharing started.');
  } catch {
    showToast('Screen sharing canceled.');
  }
}

function stopScreenShare() {
  if (state.screenStream) {
    state.screenStream.getTracks().forEach((t) => t.stop());
    state.screenStream = null;
  }
  state.isSharingScreen = false;

  const camTrack = state.localStream ? state.localStream.getVideoTracks()[0] : null;
  if (camTrack) {
    state.peers.forEach((pc) => {
      const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
      if (sender) sender.replaceTrack(camTrack).catch(() => {});
    });
  }

  const localTile = document.getElementById(`tile-${socket.id}`);
  if (localTile) {
    const video = localTile.querySelector('video');
    video.srcObject = state.localStream || null;
    video.classList.remove('screen-video');
  }

  els.shareBtn.classList.remove('active-accent');
  els.shareBtn.querySelector('.ctrl-label').textContent = 'Share';
  updateLocalTileState();
  if (state.roomId) socket.emit('toggle-state', { isSharingScreen: false });
}

// ========== MEETING RECORDING ==========
async function toggleRecording() {
  if (state.isRecording) {
    stopRecording();
    return;
  }

  if (!state.isHost && !state.allowParticipantRecord) {
    showToast('Only the Host can record this meeting.');
    return;
  }

  try {
    const stream = navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia
      ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      : state.localStream;

    if (!stream) {
      showToast('No media stream available to record.');
      return;
    }

    state.recordedChunks = [];
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    state.mediaRecorder = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) state.recordedChunks.push(e.data);
    };

    recorder.onstop = () => {
      const blob = new Blob(state.recordedChunks, { type: 'video/webm' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `WALMEET-${state.roomId}-${Date.now()}.webm`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Recording downloaded!');
    };

    recorder.start();
    state.isRecording = true;
    els.recordBtn.classList.add('recording');
    els.recordingBadge.classList.remove('hidden');
    showToast('Meeting recording started...');
  } catch {
    showToast('Could not start recording.');
  }
}

function stopRecording() {
  if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
    state.mediaRecorder.stop();
  }
  state.isRecording = false;
  els.recordBtn.classList.remove('recording');
  els.recordingBadge.classList.add('hidden');
}

// ========== RENDERING PANELS ==========
function renderAttendance() {
  const list = state.attendance || [];
  const total = list.length;
  const present = list.filter((r) => r.status === 'Present').length;
  const left = list.filter((r) => r.status === 'Left').length;

  els.statTotal.textContent = total;
  els.statPresent.textContent = present;
  els.statLeft.textContent = left;
  els.attendanceCountTop.textContent = total;

  // List view
  els.attendanceListContainer.innerHTML = list.length === 0
    ? '<p style="color:#94a3b8;font-size:0.84rem;text-align:center;padding:20px;">No attendance records yet.</p>'
    : list.map((rec, idx) => `
      <div class="att-row">
        <img
          class="att-thumb"
          src="${rec.snapshotUrl || rec.snapshot || ''}"
          alt="${escapeHtml(rec.name)}"
          data-idx="${idx}"
          loading="lazy"
          title="Click to view full size"
        />
        <div class="att-info">
          <div class="att-name">${idx + 1}. ${escapeHtml(rec.name)} ${rec.employeeId ? `<span class="host-tag" style="background:#334155;">ID: ${escapeHtml(rec.employeeId)}</span>` : ''} ${rec.role === 'Host' ? '<span class="host-tag">HOST</span>' : ''}</div>
          <div class="att-meta">
            ${rec.phone ? `📞 ${escapeHtml(rec.phone)}<br/>` : ''}
            ${rec.email ? `✉️ ${escapeHtml(rec.email)}<br/>` : ''}
            Joined: ${formatTime(rec.joinTime)}<br/>
            ${rec.leaveTime ? `Left: ${formatTime(rec.leaveTime)} • ` : ''}Duration: ${escapeHtml(rec.durationFormatted || '0s')}
          </div>
        </div>
        <span class="att-status ${rec.status === 'Present' ? 'present' : 'left'}">
          ${rec.status === 'Present' ? 'Present' : 'Left'}
        </span>
      </div>
    `).join('');

  // Gallery view
  els.snapshotGalleryContainer.innerHTML = list.length === 0
    ? '<p style="color:#94a3b8;font-size:0.84rem;text-align:center;padding:20px;grid-column:1/-1;">No snapshots captured yet.</p>'
    : list.map((rec, idx) => `
      <div class="gallery-card" data-idx="${idx}">
        <img src="${rec.snapshotUrl || rec.snapshot || ''}" alt="${escapeHtml(rec.name)}" loading="lazy" />
        <div class="gallery-cap">
          <strong>${escapeHtml(rec.name)}</strong>
          <span>${formatTime(rec.joinTime)}</span>
        </div>
      </div>
    `).join('');

  // Click handlers to open lightbox
  els.attendanceListContainer.querySelectorAll('.att-thumb').forEach((img) => {
    img.addEventListener('click', () => openSnapshotModal(list[Number(img.dataset.idx)]));
  });
  els.snapshotGalleryContainer.querySelectorAll('.gallery-card').forEach((card) => {
    card.addEventListener('click', () => openSnapshotModal(list[Number(card.dataset.idx)]));
  });
}

function openSnapshotModal(rec) {
  const src = rec && (rec.snapshotUrl || rec.snapshot);
  if (!rec || !src) return;
  els.modalSnapshotImg.src = src;
  els.modalSnapshotName.textContent = rec.name;
  els.modalSnapshotTime.textContent = `Joined: ${formatDateTime(rec.joinTime)} • Status: ${rec.status}`;
  els.downloadSnapshotLink.href = src;
  els.downloadSnapshotLink.download = `snapshot-${rec.name.replace(/\s+/g, '_')}.jpg`;
  els.snapshotModal.classList.remove('hidden');
}

function renderParticipants() {
  const arr = Array.from(state.participants.values());
  els.participantsCountTab.textContent = arr.length;
  els.participantsCountBar.textContent = arr.length;

  els.hostControlsBar.classList.toggle('hidden', !state.isHost);
  if (els.endMeetingBtn) {
    els.endMeetingBtn.classList.toggle('hidden', !state.isHost);
  }
  document.querySelectorAll('.tile-remove-btn').forEach((btn) => {
    btn.classList.toggle('hidden', !state.isHost);
  });
  els.toggleLockBtn.textContent = state.locked ? '🔓 Unlock Meeting' : '🔒 Lock Meeting';
  els.lockBadge.classList.toggle('hidden', !state.locked);
  const wrBtn = $('toggleWaitingRoomBtn');
  if (wrBtn) {
    wrBtn.textContent = state.waitingRoomEnabled ? '⏳ Waiting Room: ON' : '⏳ Waiting Room: OFF';
  }
  const wrChk = $('waitingRoomSettingsCheckbox');
  if (wrChk) {
    wrChk.checked = !!state.waitingRoomEnabled;
    wrChk.disabled = !state.isHost;
  }
  renderWaitingRoom();
  const recPermBtn = $('toggleRecordPermBtn');
  if (recPermBtn) {
    recPermBtn.textContent = state.allowParticipantRecord ? '⏺️ Everyone Can Record' : '⏺️ Host Only Record';
  }
  const recCheckbox = $('allowParticipantRecordCheckbox');
  if (recCheckbox) {
    recCheckbox.checked = !!state.allowParticipantRecord;
    recCheckbox.disabled = !state.isHost;
  }

  els.participantsListContainer.innerHTML = arr.map((p) => `
    <div class="p-row">
      <div class="avatar-circle">${p.photo ? `<img class="avatar-photo" src="${p.photo}" alt="${escapeHtml(p.name)}" />` : escapeHtml(getInitial(p.name))}</div>
      <div class="p-info">
        <div class="p-name">${escapeHtml(p.name)}${p.id === socket.id ? ' (You)' : ''}</div>
        <div class="p-role">${p.phone ? `📞 ${escapeHtml(p.phone)} • ` : ''}${p.isHost ? 'Host' : 'Participant'} ${p.handRaised ? '• ✋ Hand Raised' : ''}</div>
      </div>
      <div class="p-actions">
        <span>${p.micOn ? '🎤' : '🔇'}</span>
        <span>${p.camOn ? '📹' : '🚫'}</span>
        ${state.isHost && p.id !== socket.id
          ? `<button class="make-host-btn" data-id="${p.id}" data-name="${escapeHtml(p.name)}" title="Transfer Host role">👑 Make Host</button>
             <button class="mute-user-btn ${p.micOn ? '' : 'muted'}" data-id="${p.id}" data-mic="${p.micOn ? '1' : '0'}">${p.micOn ? 'Mute' : 'Unmute'}</button>
             <button class="kick-btn" data-id="${p.id}">Remove</button>`
          : ''}
      </div>
    </div>
  `).join('');

  els.participantsListContainer.querySelectorAll('.make-host-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.id;
      const targetName = btn.dataset.name || 'this participant';
      if (confirm(`Transfer Host control to ${targetName}?`)) {
        socket.emit('host-make-host', { targetId });
      }
    });
  });

  els.participantsListContainer.querySelectorAll('.mute-user-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.dataset.id;
      if (btn.dataset.mic === '1') {
        socket.emit('host-mute-user', { targetId });
      } else {
        socket.emit('host-request-unmute', { targetId });
        showToast('Unmute request sent to participant.');
      }
    });
  });

  els.participantsListContainer.querySelectorAll('.kick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (confirm('Are you sure you want to remove this participant from the meeting?')) {
        socket.emit('host-remove-user', { targetId: btn.dataset.id });
      }
    });
  });
}

function renderWaitingRoom() {
  const panel = $('waitingRoomPanel');
  const listEl = $('waitingRoomList');
  const countEl = $('waitingCount');
  if (!panel || !listEl || !countEl) return;

  const list = state.waitingRoom || [];
  countEl.textContent = list.length;

  if (!state.isHost || list.length === 0) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  listEl.innerHTML = list.map((w) => `
    <div class="wait-row">
      <div class="wait-name">👤 ${escapeHtml(w.name)}${w.phone ? `<br/><small style="color:#94a3b8;font-weight:400;">📞 ${escapeHtml(w.phone)}</small>` : ''}</div>
      <div class="wait-actions">
        <button type="button" class="admit-btn" data-id="${escapeHtml(w.id)}">✓ Admit</button>
        <button type="button" class="deny-btn" data-id="${escapeHtml(w.id)}">✕ Deny</button>
      </div>
    </div>
  `).join('');

  listEl.querySelectorAll('.admit-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('host-admit-user', { targetId: btn.dataset.id });
    });
  });
  listEl.querySelectorAll('.deny-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      socket.emit('host-deny-user', { targetId: btn.dataset.id });
    });
  });
}

function appendChatMessage(msg) {
  const isSelf = msg.senderId === socket.id;
  const div = document.createElement('div');
  div.className = `chat-bubble ${isSelf ? 'self' : ''}`;
  div.innerHTML = `
    <div class="chat-head">
      <strong>${escapeHtml(msg.senderName)}${msg.isHost ? ' (Host)' : ''}</strong>
      <span>${formatTime(msg.timestamp)}</span>
    </div>
    <div class="chat-text">${escapeHtml(msg.text)}</div>
  `;
  els.chatMessages.appendChild(div);
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;

  if (state.activeTab !== 'chat' || els.sidePanel.classList.contains('hidden')) {
    state.unreadChat++;
    els.chatUnreadBadge.textContent = state.unreadChat;
    els.chatUnreadBadge.classList.remove('hidden');
  }
}

function showFloatingReaction(name, emoji) {
  const el = document.createElement('div');
  el.className = 'floating-reaction';
  el.style.left = `${15 + Math.random() * 70}%`;
  el.innerHTML = `${escapeHtml(emoji)}<span>${escapeHtml(name)}</span>`;
  els.reactionOverlay.appendChild(el);
  setTimeout(() => el.remove(), 3100);
}

// ========== PRINTABLE / PDF ATTENDANCE REPORT ==========
function printAttendanceReport() {
  const list = state.attendance || [];
  const win = window.open('', '_blank');
  if (!win) {
    showToast('Popup blocked! Please allow popups in your browser.');
    return;
  }

  const rowsHtml = list.map((rec, i) => `
    <tr>
      <td>${i + 1}</td>
      <td>${(rec.snapshotUrl || rec.snapshot) ? `<img src="${rec.snapshotUrl || rec.snapshot}" style="width:90px;height:68px;object-fit:cover;border-radius:6px;" />` : 'N/A'}</td>
      <td><strong>${escapeHtml(rec.name)}</strong>${rec.employeeId ? `<br/><small>ID: ${escapeHtml(rec.employeeId)}</small>` : ''}${rec.phone ? `<br/><small>📞 ${escapeHtml(rec.phone)}</small>` : ''}${rec.email ? `<br/><small>✉️ ${escapeHtml(rec.email)}</small>` : ''}<br/><small>${escapeHtml(rec.role)}</small></td>
      <td>${escapeHtml(rec.status)}</td>
      <td>${formatDateTime(rec.joinTime)}</td>
      <td>${rec.leaveTime ? formatDateTime(rec.leaveTime) : 'In Meeting'}</td>
      <td>${escapeHtml(rec.durationFormatted || '0s')}</td>
    </tr>
  `).join('');

  win.document.write(`
    <!DOCTYPE html>
    <html lang="bn">
    <head>
      <meta charset="UTF-8" />
      <title>Attendance Sheet - ${escapeHtml(state.roomId)}</title>
      <style>
        body { font-family: 'Noto Sans Bengali', Arial, sans-serif; padding: 24px; color: #111; }
        h1 { margin: 0 0 4px; font-size: 22px; }
        .meta { color: #555; margin-bottom: 18px; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; font-size: 13px; }
        th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; vertical-align: middle; }
        th { background: #f1f5f9; }
        @media print { button { display: none; } }
      </style>
    </head>
    <body>
      <h1>WALMEET Attendance Sheet</h1>
      <div class="meta">
        Meeting ID: <strong>${escapeHtml(state.roomId)}</strong> |
        Generated: ${new Date().toLocaleString('en-GB', { hour12: true })} |
        Total Records: <strong>${list.length}</strong>
      </div>
      <button onclick="window.print()" style="margin-bottom:14px;padding:8px 16px;background:#2563eb;color:#fff;border:none;border-radius:6px;cursor:pointer;">Print / Save PDF</button>
      <table>
        <thead>
          <tr>
            <th>SL</th>
            <th>Snapshot</th>
            <th>Name & Role</th>
            <th>Status</th>
            <th>Join Time</th>
            <th>Leave Time</th>
            <th>Duration</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    </body>
    </html>
  `);
  win.document.close();
}

function switchTab(tabName) {
  state.activeTab = tabName;
  els.sidePanel.classList.remove('hidden');

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-content').forEach((content) => {
    content.classList.toggle('active', content.id === `tab-${tabName}`);
  });

  if (tabName === 'chat') {
    state.unreadChat = 0;
    els.chatUnreadBadge.classList.add('hidden');
  }
}

// ========== SOCKET.IO EVENTS ==========
socket.on('join-error', ({ message }) => {
  showLobbyError(message);
});

async function connectLiveKitSFU(roomId, self) {
  if (!window.LivekitClient || !window.LivekitClient.Room) return false;
  try {
    const res = await fetch('/api/livekit-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        roomId,
        identity: self.id,
        name: self.name,
        isHost: self.isHost
      })
    });
    if (!res.ok) return false;
    const { url, token } = await res.json();
    if (!url || !token) return false;

    const LK = window.LivekitClient;
    const lkRoom = new LK.Room({
      adaptiveStream: true,
      dynacast: true
    });

    function attachRemoteTrack(track, participant) {
      const peerId = participant.identity;
      const peerInfo = state.participants.get(peerId) || {
        id: peerId,
        name: participant.name || 'Participant',
        isHost: false,
        micOn: true,
        camOn: true,
        handRaised: false,
        isSharingScreen: false
      };
      const tile = createOrGetVideoTile(peerInfo, false);

      if (track.kind === 'video') {
        const video = tile.querySelector('video');
        if (video) {
          track.attach(video);
          video.play().catch(() => {});
          if (track.source === LK.Track.Source.ScreenShare) {
            video.classList.add('screen-video');
            peerInfo.isSharingScreen = true;
            state.participants.set(peerId, peerInfo);
            syncScreenShareSpotlight();
          }
        }
        const pill = tile.querySelector('.conn-status-pill');
        if (pill) {
          pill.textContent = '🟢 Live (SFU)';
          pill.className = 'conn-status-pill connected';
        }
      } else if (track.kind === 'audio') {
        let audioEl = document.getElementById(`audio-${peerId}`);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.id = `audio-${peerId}`;
          audioEl.autoplay = true;
          audioEl.playsInline = true;
          audioEl.style.display = 'none';
          document.body.appendChild(audioEl);
        }
        track.attach(audioEl);
        audioEl.muted = false;
        audioEl.volume = 1.0;
        audioEl.play().catch(() => {
          showToast('Tap anywhere on the screen to unmute audio.');
        });
        const pill = tile.querySelector('.conn-status-pill');
        if (pill) {
          pill.textContent = '🟢 Live';
          pill.className = 'conn-status-pill connected';
        }
      }
    }

    lkRoom.on(LK.RoomEvent.ParticipantConnected, (participant) => {
      const tile = document.getElementById(`tile-${participant.identity}`);
      if (tile) {
        const pill = tile.querySelector('.conn-status-pill');
        if (pill) {
          pill.textContent = '🟢 Live';
          pill.className = 'conn-status-pill connected';
        }
      }
    });

    lkRoom.on(LK.RoomEvent.TrackSubscribed, (track, publication, participant) => {
      attachRemoteTrack(track, participant);
    });

    lkRoom.on(LK.RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
      const peerId = participant.identity;
      try { track.detach(); } catch {}
      if (track.source === LK.Track.Source.ScreenShare) {
        const info = state.participants.get(peerId);
        if (info) {
          info.isSharingScreen = false;
          syncScreenShareSpotlight();
        }
      }
    });

    await lkRoom.connect(url, token);
    state.livekitRoom = lkRoom;
    state.usingLiveKit = true;

    // Immediately mark all participants already present in LiveKit as Live (even if cam/mic are OFF)
    try {
      lkRoom.remoteParticipants.forEach((remoteP) => {
        const peerId = remoteP.identity;
        const tile = document.getElementById(`tile-${peerId}`);
        if (tile) {
          const pill = tile.querySelector('.conn-status-pill');
          if (pill) {
            pill.textContent = '🟢 Live';
            pill.className = 'conn-status-pill connected';
          }
        }
        remoteP.trackPublications.forEach((pub) => {
          if (pub.isSubscribed && pub.track) {
            attachRemoteTrack(pub.track, remoteP);
          }
        });
      });
    } catch (err) {
      console.warn('Attach existing LiveKit tracks error:', err);
    }

    // Unlock audio playback explicitly for browsers (Chrome / Safari / Edge)
    if (typeof lkRoom.startAudio === 'function') {
      lkRoom.startAudio().catch(() => {
        showToast('Tap anywhere on the screen to hear audio.');
      });
    }

    // Reuse already-captured localStream tracks (avoids double getUserMedia camera lock on Android/Windows!)
    try {
      const audioTrack = state.localStream && state.localStream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.enabled = !!state.micOn;
        await lkRoom.localParticipant.publishTrack(audioTrack, {
          source: LK.Track.Source.Microphone
        });
      } else if (state.micOn) {
        await lkRoom.localParticipant.setMicrophoneEnabled(true);
      }
    } catch (err) {
      console.warn('LiveKit mic publish warning:', err);
    }

    try {
      const videoTrack = state.localStream && state.localStream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = !!state.camOn;
        await lkRoom.localParticipant.publishTrack(videoTrack, {
          source: LK.Track.Source.Camera,
          simulcast: true
        });
      } else if (state.camOn) {
        await lkRoom.localParticipant.setCameraEnabled(true);
      }
    } catch (err) {
      console.warn('LiveKit cam publish warning:', err);
    }

    // Keep connection status badge fresh on any reconnect
    lkRoom.on(LK.RoomEvent.ConnectionStateChanged, (connState) => {
      if (connState === 'connected') {
        document.querySelectorAll('.conn-status-pill').forEach((pill) => {
          pill.textContent = '🟢 Live';
          pill.className = 'conn-status-pill connected';
        });
      }
    });

    showToast('⚡ Connected via LiveKit SFU (High-Capacity Mode)');
    return true;
  } catch (err) {
    console.warn('LiveKit connect failed, falling back to P2P:', err);
    return false;
  }
}

socket.on('room-joined', async ({ roomId, self, locked, waitingRoomEnabled, waitingRoom, allowParticipantRecord, allowParticipantDownload, allowParticipantShare, participants, chat, attendance }) => {
  state.roomId = roomId;
  state.isHost = self.isHost;
  state.locked = locked;
  state.waitingRoomEnabled = !!waitingRoomEnabled;
  state.waitingRoom = Array.isArray(waitingRoom) ? waitingRoom : [];
  state.allowParticipantRecord = !!allowParticipantRecord;
  state.allowParticipantDownload = !!allowParticipantDownload;
  state.allowParticipantShare = !!allowParticipantShare;
  state.downloadApprovedForMe = false;
  state.shareApprovedForMe = false;
  const wrOverlay = $('waitingRoomOverlay');
  if (wrOverlay) wrOverlay.classList.add('hidden');
  state.participants.clear();
  state.participants.set(self.id, self);
  participants.forEach((p) => state.participants.set(p.id, p));

  state.attendance = attendance || [];
  state.chat = chat || [];

  els.lobbyView.classList.add('hidden');
  els.meetingView.classList.remove('hidden');
  els.activeRoomIdDisplay.textContent = roomId;

  // On mobile/narrow screens, keep the side panel closed by default so video is full-screen
  if (window.innerWidth <= 900) {
    els.sidePanel.classList.add('hidden');
  } else {
    els.sidePanel.classList.remove('hidden');
  }

  // Create local tile
  const localTile = createOrGetVideoTile(self, true);
  const localVideo = localTile.querySelector('video');
  if (localVideo && state.localStream) {
    localVideo.srcObject = state.localStream;
  }

  // Create tiles for existing participants
  participants.forEach((p) => {
    createOrGetVideoTile(p, false);
  });

  // Render chat history
  els.chatMessages.innerHTML = '';
  state.chat.forEach(appendChatMessage);

  renderAttendance();
  renderParticipants();
  startMeetingTimer();

  // Check whether server has LiveKit SFU enabled (NEVER fall back to crashing P2P mesh for large meetings!)
  if (state.serverHasLiveKit === null) {
    try {
      const cfgRes = await fetch('/api/livekit-config');
      const cfg = await cfgRes.json();
      state.serverHasLiveKit = !!(cfg && cfg.enabled);
    } catch {
      state.serverHasLiveKit = false;
    }
  }

  if (state.serverHasLiveKit) {
    // Retry LiveKit SFU up to 3 times if network hiccups
    let ok = false;
    for (let attempt = 1; attempt <= 3 && !ok; attempt++) {
      ok = await connectLiveKitSFU(roomId, self);
      if (!ok && attempt < 3) {
        await new Promise((r) => setTimeout(r, 1500));
      }
    }
    if (!ok) {
      showToast('⚠ Network busy connecting to SFU server. Please check internet and rejoin.');
    }
  } else {
    participants.forEach((p) => {
      createPeerConnection(p.id, true);
    });
  }

  showToast(`Joined Meeting ${roomId}! Auto snapshot & attendance saved.`);
});

socket.on('user-joined', ({ participant, attendance }) => {
  state.participants.set(participant.id, participant);
  state.attendance = attendance || state.attendance;
  createOrGetVideoTile(participant, false);
  renderParticipants();
  renderAttendance();
  playJoinBeep();
  showToast(`${participant.name} joined the meeting (snapshot saved).`);
});

socket.on('attendance-updated', ({ attendance }) => {
  state.attendance = attendance || [];
  renderAttendance();
});

socket.on('participant-updated', ({ participant }) => {
  state.participants.set(participant.id, participant);
  updateTileState(participant);
  renderParticipants();
});

socket.on('participants-sync', ({ participants }) => {
  participants.forEach((p) => {
    state.participants.set(p.id, p);
    updateTileState(p);
  });
  renderParticipants();
});

socket.on('user-left', ({ socketId, name }) => {
  const pc = state.peers.get(socketId);
  if (pc) {
    pc.close();
    state.peers.delete(socketId);
  }
  pendingCandidates.delete(socketId);
  const audioEl = document.getElementById(`audio-${socketId}`);
  if (audioEl) audioEl.remove();
  state.participants.delete(socketId);
  removeVideoTile(socketId);
  renderParticipants();
  showToast(`${name || 'A participant'} left the meeting.`);
});

async function flushPendingCandidates(peerId, pc) {
  const queue = pendingCandidates.get(peerId);
  if (!queue || !queue.length) return;
  pendingCandidates.delete(peerId);
  for (const cand of queue) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(cand));
    } catch (err) {
      console.warn('Queued ICE error:', err);
    }
  }
}

socket.on('webrtc-offer', async ({ from, offer }) => {
  if (state.usingLiveKit || state.serverHasLiveKit) return;
  const pc = await createPeerConnection(from, false);
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    await flushPendingCandidates(from, pc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('webrtc-answer', { to: from, answer });
  } catch (err) {
    console.warn('Handle offer error:', err);
  }
});

socket.on('webrtc-answer', async ({ from, answer }) => {
  if (state.usingLiveKit || state.serverHasLiveKit) return;
  const pc = state.peers.get(from);
  if (!pc) return;
  try {
    await pc.setRemoteDescription(new RTCSessionDescription(answer));
    await flushPendingCandidates(from, pc);
  } catch (err) {
    console.warn('Handle answer error:', err);
  }
});

socket.on('webrtc-ice-candidate', async ({ from, candidate }) => {
  if (state.usingLiveKit || state.serverHasLiveKit || !candidate) return;
  const pc = state.peers.get(from);
  if (!pc || !pc.remoteDescription || !pc.remoteDescription.type) {
    if (!pendingCandidates.has(from)) pendingCandidates.set(from, []);
    pendingCandidates.get(from).push(candidate);
    return;
  }
  try {
    await pc.addIceCandidate(new RTCIceCandidate(candidate));
  } catch (err) {
    console.warn('ICE error:', err);
  }
});

socket.on('chat-message', (msg) => {
  state.chat.push(msg);
  appendChatMessage(msg);
});

socket.on('reaction', ({ name, emoji }) => {
  showFloatingReaction(name, emoji);
});

socket.on('muted-by-host', ({ exceptId }) => {
  if (socket.id !== exceptId && state.micOn) {
    state.micOn = false;
    if (state.localStream) {
      state.localStream.getAudioTracks().forEach((t) => { t.enabled = false; });
    }
    if (state.usingLiveKit && state.livekitRoom) {
      state.livekitRoom.localParticipant.setMicrophoneEnabled(false).catch(() => {});
    }
    syncMediaButtons();
    updateLocalTileState();
    showToast('The Host muted everyone. Click the Mute/Mic button below to unmute yourself.');
  }
});

socket.on('cam-off-by-host', ({ exceptId }) => {
  if (socket.id !== exceptId && state.camOn) {
    state.camOn = false;
    if (state.localStream) {
      state.localStream.getVideoTracks().forEach((t) => { t.enabled = false; });
    }
    if (state.usingLiveKit && state.livekitRoom) {
      state.livekitRoom.localParticipant.setCameraEnabled(false).catch(() => {});
    }
    syncMediaButtons();
    updateLocalTileState();
    showToast("The Host turned off everyone's camera. Click Camera below to turn it back on.");
  }
});

socket.on('room-lock-updated', ({ locked }) => {
  state.locked = locked;
  renderParticipants();
  showToast(locked ? 'The Host has locked the meeting.' : 'The meeting has been unlocked.');
});

socket.on('record-perm-updated', ({ allowParticipantRecord }) => {
  state.allowParticipantRecord = !!allowParticipantRecord;
  renderParticipants();
  showToast(allowParticipantRecord
    ? 'The Host allowed everyone to record.'
    : 'Only the Host can record the meeting now.');
});

socket.on('waiting-room-entered', ({ roomId }) => {
  const overlay = $('waitingRoomOverlay');
  const text = $('waitingOverlayText');
  if (text) text.textContent = `Meeting ${roomId} — You are in the Waiting Room. Please wait for the Host to admit you...`;
  if (overlay) overlay.classList.remove('hidden');
});

socket.on('waiting-room-denied', ({ message }) => {
  const overlay = $('waitingRoomOverlay');
  if (overlay) overlay.classList.add('hidden');
  showLobbyError(message || 'The Host declined your request to join.');
});

socket.on('waiting-room-toggle-updated', ({ waitingRoomEnabled }) => {
  state.waitingRoomEnabled = !!waitingRoomEnabled;
  renderParticipants();
  showToast(waitingRoomEnabled
    ? '⏳ Waiting Room enabled.'
    : 'Waiting Room disabled — everyone can join directly.');
});

socket.on('waiting-room-updated', ({ waitingRoom, newApplicant }) => {
  state.waitingRoom = Array.isArray(waitingRoom) ? waitingRoom : [];
  renderWaitingRoom();
  if (newApplicant && newApplicant.name) {
    playJoinBeep();
    showToast(`⏳ ${newApplicant.name} is waiting in the Waiting Room! (Check Participants tab)`);
    if (state.isHost) switchTab('participants');
  }
});

socket.on('download-perm-updated', ({ allowParticipantDownload }) => {
  state.allowParticipantDownload = !!allowParticipantDownload;
  const chk = $('allowParticipantDownloadCheckbox');
  if (chk) chk.checked = !!allowParticipantDownload;
  showToast(allowParticipantDownload
    ? 'Host allowed everyone to download the Attendance Sheet.'
    : 'Only the Host can download the Attendance Sheet now.');
});

socket.on('download-perm-requested', ({ requesterId, requesterName, fileType }) => {
  playJoinBeep();
  const allowed = confirm(`${requesterName} is requesting permission to download the ${fileType} Attendance Sheet.\n\nAllow this download?`);
  socket.emit('host-respond-download-perm', { targetId: requesterId, allowed });
});

socket.on('download-perm-response', ({ allowed }) => {
  if (allowed) {
    state.downloadApprovedForMe = true;
    showToast('✅ Host approved your Attendance Sheet download!');
    if (pendingDownloadType) {
      const t = pendingDownloadType;
      pendingDownloadType = null;
      handleDownloadRequest(t);
    }
  } else {
    pendingDownloadType = null;
    showToast('❌ The Host declined your download request.');
  }
});

socket.on('share-perm-updated', ({ allowParticipantShare }) => {
  state.allowParticipantShare = !!allowParticipantShare;
  const chk = $('allowParticipantShareCheckbox');
  if (chk) chk.checked = !!allowParticipantShare;
  showToast(allowParticipantShare
    ? 'Host allowed everyone to share screen.'
    : 'Only the Host (or approved users) can share screen now.');
});

socket.on('share-perm-requested', ({ requesterId, requesterName }) => {
  playJoinBeep();
  const allowed = confirm(`${requesterName} is requesting permission to share their screen.\n\nAllow screen sharing?`);
  socket.emit('host-respond-share-perm', { targetId: requesterId, allowed });
});

socket.on('share-perm-response', ({ allowed }) => {
  if (allowed) {
    state.shareApprovedForMe = true;
    showToast('✅ Host approved your screen share! Click Share to start.');
    toggleScreenShare();
  } else {
    showToast('❌ The Host declined your screen share request.');
  }
});

socket.on('muted-single-by-host', () => {
  if (state.micOn) {
    state.micOn = false;
    if (state.localStream) {
      state.localStream.getAudioTracks().forEach((t) => { t.enabled = false; });
    }
    syncMediaButtons();
    updateLocalTileState();
    socket.emit('toggle-state', { micOn: false });
    showToast('The Host has muted you.');
  }
});

socket.on('unmute-requested-by-host', () => {
  if (confirm('The Host asked you to unmute your microphone. Unmute now?')) {
    if (!state.micOn) toggleMic();
  }
});

socket.on('promoted-to-host', () => {
  state.isHost = true;
  renderParticipants();
  playJoinBeep();
  showToast('👑 You are now the Host of this meeting.');
});

socket.on('demoted-from-host', ({ newHostName }) => {
  state.isHost = false;
  renderParticipants();
  showToast(`Host role transferred to ${newHostName || 'another participant'}.`);
});

socket.on('removed-by-host', ({ message }) => {
  alert(message || 'You have been removed from the meeting by the Host.');
  leaveMeeting();
});

socket.on('meeting-ended-by-host', ({ message }) => {
  alert(message || 'The Host has ended the meeting for everyone.');
  leaveMeeting();
});

// ========== UI EVENT LISTENERS ==========
els.userNameInput.addEventListener('input', () => {
  els.previewAvatarLetter.textContent = getInitial(els.userNameInput.value);
});

els.generateRoomBtn.addEventListener('click', () => {
  els.roomIdInput.value = generateRoomId();
});

els.previewMicBtn.addEventListener('click', toggleMic);
els.previewCamBtn.addEventListener('click', toggleCam);
els.joinBtn.addEventListener('click', joinMeeting);
els.userNameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinMeeting();
});

els.micBtn.addEventListener('click', toggleMic);
els.camBtn.addEventListener('click', toggleCam);
els.shareBtn.addEventListener('click', toggleScreenShare);
els.recordBtn.addEventListener('click', toggleRecording);

els.handBtn.addEventListener('click', () => {
  state.handRaised = !state.handRaised;
  els.handBtn.classList.toggle('active-accent', state.handRaised);
  updateLocalTileState();
  socket.emit('toggle-state', { handRaised: state.handRaised });
});

els.reactionBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  els.reactionMenu.classList.toggle('hidden');
});

document.addEventListener('click', () => {
  els.reactionMenu.classList.add('hidden');
});

els.reactionMenu.querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    socket.emit('send-reaction', { emoji: btn.dataset.emoji });
    els.reactionMenu.classList.add('hidden');
  });
});

// Always generate shareable public invite links (even from Electron localhost)
const PUBLIC_BASE_URL = 'https://walmeet.onrender.com';

function getMeetingLink(roomId) {
  const host = window.location.hostname;
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '' || window.location.protocol === 'file:';
  const base = isLocal ? PUBLIC_BASE_URL : window.location.origin;
  return `${base}/meeting/${encodeURIComponent(roomId)}`;
}

// Reliable copy helper that works in Electron, Android WebView, HTTP & HTTPS
async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return !!ok;
  } catch {
    return false;
  }
}

els.copyInviteBtn.addEventListener('click', async () => {
  const link = getMeetingLink(state.roomId);
  const copied = await copyTextToClipboard(link);
  if (copied) {
    showToast(`Meeting link copied: ${link}`);
  } else {
    showToast(`Link: ${link}`);
  }
});

els.toggleViewBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  const menu = $('viewModeMenu');
  if (menu) menu.classList.toggle('hidden');
});

document.addEventListener('click', () => {
  const menu = $('viewModeMenu');
  if (menu) menu.classList.add('hidden');
});

const VIEW_LABELS = {
  speaker: '▤ Speaker',
  gallery: '⊞ Gallery',
  dynamic: '▥ Dynamic',
  'multi-speaker': '▦ Multi-speaker',
  immersive: '🖼 Immersive'
};

document.querySelectorAll('.view-opt').forEach((opt) => {
  opt.addEventListener('click', (e) => {
    e.stopPropagation();
    const mode = opt.dataset.view;
    state.viewMode = mode;
    els.videoStage.classList.remove('speaker-mode', 'dynamic-mode', 'multi-speaker-mode', 'immersive-mode');
    if (mode !== 'gallery') {
      els.videoStage.classList.add(`${mode}-mode`);
    }
    document.querySelectorAll('.view-opt').forEach((b) => b.classList.toggle('active', b === opt));
    els.viewModeLabel.textContent = VIEW_LABELS[mode] || '⊞ Gallery';
    const menu = $('viewModeMenu');
    if (menu) menu.classList.add('hidden');
    showToast(`View changed to ${VIEW_LABELS[mode] || mode}`);
  });
});

els.topAttendanceBtn.addEventListener('click', () => switchTab('attendance'));
els.attendanceBtn.addEventListener('click', () => switchTab('attendance'));
els.participantsBtn.addEventListener('click', () => switchTab('participants'));
els.chatBtn.addEventListener('click', () => switchTab('chat'));
els.closeSidePanelBtn.addEventListener('click', () => els.sidePanel.classList.add('hidden'));

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

els.attListViewBtn.addEventListener('click', () => {
  state.attSubView = 'list';
  els.attListViewBtn.classList.add('active');
  els.attGalleryViewBtn.classList.remove('active');
  els.attendanceListContainer.classList.remove('hidden');
  els.snapshotGalleryContainer.classList.add('hidden');
});

els.attGalleryViewBtn.addEventListener('click', () => {
  state.attSubView = 'gallery';
  els.attGalleryViewBtn.classList.add('active');
  els.attListViewBtn.classList.remove('active');
  els.snapshotGalleryContainer.classList.remove('hidden');
  els.attendanceListContainer.classList.add('hidden');
});

let pendingDownloadType = null;

function canDownloadAttendance() {
  return state.isHost || state.allowParticipantDownload || state.downloadApprovedForMe;
}

function handleDownloadRequest(type) {
  if (!state.roomId) return;
  if (canDownloadAttendance()) {
    if (type === 'csv') {
      window.location.href = `/api/room/${encodeURIComponent(state.roomId)}/attendance.csv`;
      showToast('Downloading Attendance CSV sheet...');
    } else {
      printAttendanceReport();
    }
    return;
  }

  if (confirm(`Only the Host can download the ${type === 'pdf' ? 'PDF/Print' : 'CSV/Excel'} Attendance Sheet.\nSend a permission request to the Host?`)) {
    pendingDownloadType = type;
    socket.emit('request-download-perm', { type });
    showToast('Permission request sent to the Host. Please wait...');
  }
}

els.downloadCsvBtn.addEventListener('click', () => handleDownloadRequest('csv'));
els.printReportBtn.addEventListener('click', () => handleDownloadRequest('pdf'));

els.retakeSnapshotBtn.addEventListener('click', () => {
  const localTile = document.getElementById(`tile-${socket.id}`);
  const videoEl = localTile ? localTile.querySelector('video') : null;
  const newSnap = captureSnapshot(videoEl, state.userName, state.roomId);
  socket.emit('update-snapshot', { snapshot: newSnap });
  showToast('Your new snapshot has been updated!');
});

els.muteAllBtn.addEventListener('click', () => socket.emit('host-mute-all'));
const camOffAllBtnEl = $('camOffAllBtn');
if (camOffAllBtnEl) {
  camOffAllBtnEl.addEventListener('click', () => {
    socket.emit('host-cam-off-all');
    showToast("Turned off everyone's camera.");
  });
}
els.toggleLockBtn.addEventListener('click', () => socket.emit('host-toggle-lock'));

els.chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.chatInput.value.trim();
  if (!text) return;
  socket.emit('chat-message', { text });
  els.chatInput.value = '';
});

els.leaveBtn.addEventListener('click', () => {
  if (confirm('Are you sure you want to leave the meeting?')) {
    leaveMeeting();
  }
});

if (els.endMeetingBtn) {
  els.endMeetingBtn.addEventListener('click', () => {
    if (confirm('Are you sure you want to end this meeting for everyone?')) {
      socket.emit('host-end-meeting');
      leaveMeeting();
    }
  });
}

els.closeSnapshotModal.addEventListener('click', () => els.snapshotModal.classList.add('hidden'));
els.snapshotModal.querySelector('.modal-backdrop').addEventListener('click', () => els.snapshotModal.classList.add('hidden'));

// ========== MEETING SCHEDULER ==========
const schEls = {
  openBtn1: $('openScheduleModalBtn'),
  openBtn2: $('openScheduleModalBtn2'),
  modal: $('scheduleModal'),
  closeBtn: $('closeScheduleModal'),
  cancelBtn: $('cancelScheduleBtn'),
  form: $('scheduleForm'),
  title: $('schTitle'),
  dateTime: $('schDateTime'),
  duration: $('schDuration'),
  roomId: $('schRoomId'),
  genIdBtn: $('schGenIdBtn'),
  hostName: $('schHostName'),
  agenda: $('schAgenda'),
  error: $('schError'),
  list: $('schedulesList')
};

let schedulesData = [];

function getDefaultScheduleDateTime() {
  const d = new Date(Date.now() + 30 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function openScheduleModal() {
  schEls.title.value = '';
  schEls.dateTime.value = getDefaultScheduleDateTime();
  schEls.duration.value = '0';
  schEls.roomId.value = generateRoomId();
  schEls.hostName.value = els.userNameInput.value.trim() || localStorage.getItem('walmeet_name') || '';
  schEls.agenda.value = '';
  schEls.error.classList.add('hidden');
  schEls.modal.classList.remove('hidden');
  setTimeout(() => schEls.title.focus(), 50);
}

function closeScheduleModal() {
  schEls.modal.classList.add('hidden');
}

function buildGoogleCalendarUrl(sch) {
  const start = new Date(sch.dateTime);
  const end = new Date(start.getTime() + (Number(sch.durationMinutes) || 60) * 60000);
  const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const link = getMeetingLink(sch.roomId);
  const details = `${sch.agenda ? sch.agenda + '\n\n' : ''}Join WALMEET: ${link}\nMeeting ID: ${sch.roomId}\nHost: ${sch.hostName || 'Host'}`;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `WALMEET: ${sch.title}`,
    dates: `${fmt(start)}/${fmt(end)}`,
    details,
    location: link
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function renderSchedules() {
  if (!schEls.list) return;
  if (!schedulesData.length) {
    schEls.list.innerHTML = `<div class="schedule-empty">No meetings scheduled yet. Click <strong>“📅 Schedule a Meeting”</strong> above to create one.</div>`;
    return;
  }

  const now = Date.now();
  schEls.list.innerHTML = schedulesData.map((sch) => {
    const dt = new Date(sch.dateTime);
    const endMs = dt.getTime() + (Number(sch.durationMinutes) || 60) * 60000;
    const isPast = endMs < now;
    const badgeText = isPast ? 'Ended' : 'Upcoming';
    const dtText = isNaN(dt.getTime()) ? sch.dateTime : dt.toLocaleString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    });

    return `
      <div class="sch-card">
        <div class="sch-card-top">
          <div class="sch-title">${escapeHtml(sch.title)}</div>
          <span class="sch-badge ${isPast ? 'past' : ''}">${badgeText}</span>
        </div>
        <div class="sch-meta">
          🕒 ${escapeHtml(dtText)} (${Number(sch.durationMinutes) === 0 ? '∞ Unlimited' : `${escapeHtml(sch.durationMinutes)} min`})<br/>
          🔑 Meeting ID: <strong class="mono">${escapeHtml(sch.roomId)}</strong><br/>
          👤 Host: ${escapeHtml(sch.hostName || 'Host')}
        </div>
        ${sch.agenda ? `<div class="sch-agenda">${escapeHtml(sch.agenda)}</div>` : ''}
        <div class="sch-actions">
          <button type="button" class="btn-primary sm sch-join-btn" data-room="${escapeHtml(sch.roomId)}">▶ Start / Join</button>
          <button type="button" class="btn-secondary sm sch-copy-btn" data-id="${escapeHtml(sch.id)}">📋 Copy Invite</button>
          <a class="btn-secondary sm" style="text-decoration:none;display:inline-flex;align-items:center;" href="${buildGoogleCalendarUrl(sch)}" target="_blank" rel="noopener">📅 Calendar</a>
          <button type="button" class="btn-danger-sm sch-del-btn" data-id="${escapeHtml(sch.id)}" title="Delete">🗑</button>
        </div>
      </div>
    `;
  }).join('');

  schEls.list.querySelectorAll('.sch-join-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.roomIdInput.value = btn.dataset.room;
      els.userNameInput.focus();
      showToast(`Meeting ID ${btn.dataset.room} loaded — enter your name & mobile number to join!`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  schEls.list.querySelectorAll('.sch-copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const sch = schedulesData.find((s) => s.id === btn.dataset.id);
      if (!sch) return;
      const dt = new Date(sch.dateTime).toLocaleString('en-GB', { hour12: true });
      const link = getMeetingLink(sch.roomId);
      const text = [
        `📅 WALMEET Meeting Invitation`,
        `Topic: ${sch.title}`,
        `Time: ${dt} (${sch.durationMinutes} min)`,
        `Host: ${sch.hostName || 'Host'}`,
        `Meeting ID: ${sch.roomId}`,
        `Join Link: ${link}`,
        sch.agenda ? `Notes: ${sch.agenda}` : ''
      ].filter(Boolean).join('\n');

      const copied = await copyTextToClipboard(text);
      if (copied) {
        const orig = btn.innerHTML;
        btn.innerHTML = '✅ Copied!';
        showToast('Invitation & public link copied! Paste in WhatsApp/Messenger.');
        setTimeout(() => { btn.innerHTML = orig; }, 2200);
      } else {
        showToast(`Join Link: ${link}`);
      }
    });
  });

  schEls.list.querySelectorAll('.sch-del-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Delete this scheduled meeting?')) return;
      try {
        await fetch(`/api/schedules/${encodeURIComponent(btn.dataset.id)}`, { method: 'DELETE' });
        schedulesData = schedulesData.filter((s) => s.id !== btn.dataset.id);
        renderSchedules();
        showToast('Schedule deleted.');
      } catch {
        showToast('Could not delete schedule.');
      }
    });
  });
}

async function loadSchedules() {
  try {
    const res = await fetch('/api/schedules');
    if (!res.ok) return;
    const data = await res.json();
    schedulesData = Array.isArray(data.schedules) ? data.schedules : [];
    renderSchedules();
  } catch {
    renderSchedules();
  }
}

if (schEls.openBtn1) schEls.openBtn1.addEventListener('click', openScheduleModal);
if (schEls.openBtn2) schEls.openBtn2.addEventListener('click', openScheduleModal);
if (schEls.closeBtn) schEls.closeBtn.addEventListener('click', closeScheduleModal);
if (schEls.cancelBtn) schEls.cancelBtn.addEventListener('click', closeScheduleModal);
if (schEls.modal) {
  schEls.modal.querySelector('.modal-backdrop').addEventListener('click', closeScheduleModal);
}
if (schEls.genIdBtn) {
  schEls.genIdBtn.addEventListener('click', () => { schEls.roomId.value = generateRoomId(); });
}

if (schEls.form) {
  schEls.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    schEls.error.classList.add('hidden');

    const payload = {
      title: schEls.title.value.trim(),
      dateTime: schEls.dateTime.value,
      durationMinutes: Number(schEls.duration.value) === 0 ? 0 : (Number(schEls.duration.value) || 60),
      roomId: (schEls.roomId.value.trim() || generateRoomId()).toUpperCase(),
      hostName: schEls.hostName.value.trim() || 'Host',
      agenda: schEls.agenda.value.trim(),
      inviteeIds: $('schInviteeIds') ? $('schInviteeIds').value.trim() : '',
      sendEmails: $('schSendEmails') ? $('schSendEmails').checked : false
    };

    try {
      const res = await fetch('/api/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        schEls.error.textContent = data.error || 'Could not save schedule.';
        schEls.error.classList.remove('hidden');
        return;
      }
      closeScheduleModal();
      if (data.emailResult && data.emailResult.sent) {
        showToast(`"${payload.title}" saved & emailed to ${data.emailResult.count} attendee(s)!`);
      } else if (data.emailResult && payload.inviteeIds && payload.sendEmails) {
        showToast(`"${payload.title}" saved! (Email not sent: ${data.emailResult.reason || 'Configure SMTP'})`);
      } else {
        showToast(`"${payload.title}" schedule saved!`);
      }
      await loadSchedules();
    } catch {
      schEls.error.textContent = 'Could not connect to server.';
      schEls.error.classList.remove('hidden');
    }
  });
}

socket.on('schedules-updated', ({ schedules }) => {
  schedulesData = Array.isArray(schedules) ? schedules : [];
  renderSchedules();
});

// ========== PROFILE SETUP ==========
const profileEls = {
  openBtn: $('openProfileBtn'),
  headerImg: $('headerProfileImg'),
  headerInitial: $('headerProfileInitial'),
  headerLabel: $('headerProfileLabel'),
  modal: $('profileModal'),
  closeBtn: $('closeProfileModal'),
  cancelBtn: $('cancelProfileBtn'),
  form: $('profileForm'),
  photoInput: $('profilePhotoInput'),
  photoPreview: $('profilePhotoPreview'),
  photoInitial: $('profilePhotoInitial'),
  removePhotoBtn: $('removeProfilePhotoBtn'),
  nameInput: $('profileNameInput'),
  titleInput: $('profileTitleInput'),
  contactInput: $('profileContactInput')
};

let userProfile = {
  name: '',
  title: '',
  contact: '',
  photo: ''
};
let draftPhoto = '';

function loadProfile() {
  try {
    const raw = localStorage.getItem('walmeet_profile');
    if (raw) {
      userProfile = { ...userProfile, ...JSON.parse(raw) };
    }
  } catch {}
  if (!userProfile.name) {
    userProfile.name = localStorage.getItem('walmeet_name') || '';
  }
  applyProfileToUI();
}

function applyProfileToUI() {
  if (userProfile.name && !els.userNameInput.value) {
    els.userNameInput.value = userProfile.name;
    els.previewAvatarLetter.textContent = getInitial(userProfile.name);
  }
  if (profileEls.headerLabel) {
    profileEls.headerLabel.textContent = userProfile.name ? userProfile.name.split(' ')[0] : 'Profile';
  }
  if (userProfile.photo) {
    if (profileEls.headerImg) {
      profileEls.headerImg.src = userProfile.photo;
      profileEls.headerImg.classList.remove('hidden');
    }
    if (profileEls.headerInitial) profileEls.headerInitial.classList.add('hidden');
  } else {
    if (profileEls.headerImg) profileEls.headerImg.classList.add('hidden');
    if (profileEls.headerInitial) {
      profileEls.headerInitial.classList.remove('hidden');
      profileEls.headerInitial.textContent = userProfile.name ? getInitial(userProfile.name) : '👤';
    }
  }
}

function openProfileModal() {
  draftPhoto = userProfile.photo || '';
  profileEls.nameInput.value = userProfile.name || els.userNameInput.value.trim() || '';
  profileEls.titleInput.value = userProfile.title || '';
  profileEls.contactInput.value = userProfile.contact || '';
  updateProfilePreview();
  profileEls.modal.classList.remove('hidden');
}

function updateProfilePreview() {
  if (draftPhoto) {
    profileEls.photoPreview.src = draftPhoto;
    profileEls.photoPreview.classList.remove('hidden');
    profileEls.photoInitial.classList.add('hidden');
  } else {
    profileEls.photoPreview.classList.add('hidden');
    profileEls.photoInitial.classList.remove('hidden');
    profileEls.photoInitial.textContent = getInitial(profileEls.nameInput.value || 'W');
  }
}

function closeProfileModal() {
  profileEls.modal.classList.add('hidden');
}

if (profileEls.openBtn) profileEls.openBtn.addEventListener('click', openProfileModal);
if (profileEls.closeBtn) profileEls.closeBtn.addEventListener('click', closeProfileModal);
if (profileEls.cancelBtn) profileEls.cancelBtn.addEventListener('click', closeProfileModal);
if (profileEls.modal) {
  profileEls.modal.querySelector('.modal-backdrop').addEventListener('click', closeProfileModal);
}
if (profileEls.nameInput) {
  profileEls.nameInput.addEventListener('input', updateProfilePreview);
}
if (profileEls.photoInput) {
  profileEls.photoInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = 200;
        c.height = 200;
        const ctx = c.getContext('2d');
        const size = Math.min(img.width, img.height);
        ctx.drawImage(img, (img.width - size) / 2, (img.height - size) / 2, size, size, 0, 0, 200, 200);
        draftPhoto = c.toDataURL('image/jpeg', 0.8);
        updateProfilePreview();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}
if (profileEls.removePhotoBtn) {
  profileEls.removePhotoBtn.addEventListener('click', () => {
    draftPhoto = '';
    updateProfilePreview();
  });
}
if (profileEls.form) {
  profileEls.form.addEventListener('submit', (e) => {
    e.preventDefault();
    userProfile = {
      name: profileEls.nameInput.value.trim(),
      title: profileEls.titleInput.value.trim(),
      contact: profileEls.contactInput.value.trim(),
      photo: draftPhoto
    };
    localStorage.setItem('walmeet_profile', JSON.stringify(userProfile));
    if (userProfile.name) {
      localStorage.setItem('walmeet_name', userProfile.name);
      els.userNameInput.value = userProfile.name;
      els.previewAvatarLetter.textContent = getInitial(userProfile.name);
    }
    applyProfileToUI();
    closeProfileModal();
    showToast('Profile saved successfully!');
  });
}

// ========== SETTINGS MODAL (AUDIO, VIDEO & HOST CONTROLS) ==========
const setEls = {
  openLobby: $('openSettingsLobbyBtn'),
  openMeeting: $('openSettingsMeetingBtn'),
  modal: $('settingsModal'),
  closeBtn: $('closeSettingsModal'),
  doneBtn: $('doneSettingsBtn'),
  micSelect: $('micDeviceSelect'),
  speakerSelect: $('speakerDeviceSelect'),
  camSelect: $('camDeviceSelect'),
  testSpeakerBtn: $('testSpeakerBtn'),
  mirrorCheckbox: $('mirrorVideoCheckbox'),
  recPermCheckbox: $('allowParticipantRecordCheckbox'),
  refreshBtn: $('refreshDevicesBtn'),
  micBar: $('micLevelBar'),
  recPermBtn: $('toggleRecordPermBtn')
};

let micAnimId = null;
let micAudioCtx = null;

async function populateDevices() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const mics = devices.filter((d) => d.kind === 'audioinput');
    const speakers = devices.filter((d) => d.kind === 'audiooutput');
    const cams = devices.filter((d) => d.kind === 'videoinput');

    const fill = (sel, list, fallback) => {
      if (!sel) return;
      const cur = sel.value;
      sel.innerHTML = list.length
        ? list.map((d, i) => `<option value="${escapeHtml(d.deviceId)}">${escapeHtml(d.label || `${fallback} ${i + 1}`)}</option>`).join('')
        : `<option value="">${fallback} not found</option>`;
      if (cur && list.some((d) => d.deviceId === cur)) sel.value = cur;
    };

    fill(setEls.micSelect, mics, 'Microphone');
    fill(setEls.speakerSelect, speakers, 'Speaker');
    fill(setEls.camSelect, cams, 'Camera');
  } catch (err) {
    console.warn('Enumerate devices error:', err);
  }
}

function startMicMeter() {
  stopMicMeter();
  if (!state.localStream || !state.localStream.getAudioTracks().length) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    micAudioCtx = new AudioCtx();
    const src = micAudioCtx.createMediaStreamSource(state.localStream);
    const analyser = micAudioCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      const avg = sum / data.length;
      const pct = Math.min(100, Math.round(avg * 2.2));
      if (setEls.micBar) setEls.micBar.style.width = `${pct}%`;
      micAnimId = requestAnimationFrame(tick);
    };
    tick();
  } catch {}
}

function stopMicMeter() {
  if (micAnimId) {
    cancelAnimationFrame(micAnimId);
    micAnimId = null;
  }
  if (micAudioCtx) {
    micAudioCtx.close().catch(() => {});
    micAudioCtx = null;
  }
  if (setEls.micBar) setEls.micBar.style.width = '0%';
}

function playTestChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.16);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.56);
    showToast('Playing speaker test sound...');
  } catch {
    showToast('Could not play speaker test sound.');
  }
}

async function switchMediaDevice(kind, deviceId) {
  if (!deviceId || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
  try {
    const constraints = kind === 'audio'
      ? { audio: { deviceId: { exact: deviceId }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }
      : { video: { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } } };
    const newStream = await navigator.mediaDevices.getUserMedia(constraints);
    const newTrack = kind === 'audio' ? newStream.getAudioTracks()[0] : newStream.getVideoTracks()[0];
    if (!newTrack) return;

    if (state.localStream) {
      const oldTracks = kind === 'audio' ? state.localStream.getAudioTracks() : state.localStream.getVideoTracks();
      oldTracks.forEach((t) => {
        state.localStream.removeTrack(t);
        t.stop();
      });
      newTrack.enabled = kind === 'audio' ? state.micOn : state.camOn;
      state.localStream.addTrack(newTrack);
    } else {
      state.localStream = newStream;
    }

    // Replace track on all live peers
    state.peers.forEach((pc) => {
      const sender = pc.getSenders().find((s) => s.track && s.track.kind === kind);
      if (sender) sender.replaceTrack(newTrack).catch(() => {});
    });

    if (kind === 'video') {
      els.previewVideo.srcObject = state.localStream;
      const localTile = document.getElementById(`tile-${socket.id}`);
      if (localTile) localTile.querySelector('video').srcObject = state.localStream;
    } else {
      startMicMeter();
    }
    showToast(kind === 'audio' ? 'Microphone switched.' : 'Camera switched.');
  } catch {
    showToast('Could not switch device.');
  }
}

function openSettingsModal() {
  setEls.modal.classList.remove('hidden');
  if (setEls.recPermCheckbox) {
    setEls.recPermCheckbox.checked = !!state.allowParticipantRecord;
    setEls.recPermCheckbox.disabled = state.roomId ? !state.isHost : false;
  }
  populateDevices();
  startMicMeter();
}

function closeSettingsModal() {
  setEls.modal.classList.add('hidden');
  stopMicMeter();
}

if (setEls.openLobby) setEls.openLobby.addEventListener('click', openSettingsModal);
if (setEls.openMeeting) setEls.openMeeting.addEventListener('click', openSettingsModal);
if (setEls.closeBtn) setEls.closeBtn.addEventListener('click', closeSettingsModal);
if (setEls.doneBtn) setEls.doneBtn.addEventListener('click', closeSettingsModal);
if (setEls.modal) setEls.modal.querySelector('.modal-backdrop').addEventListener('click', closeSettingsModal);
if (setEls.refreshBtn) setEls.refreshBtn.addEventListener('click', populateDevices);
if (setEls.testSpeakerBtn) setEls.testSpeakerBtn.addEventListener('click', playTestChime);
if (setEls.micSelect) setEls.micSelect.addEventListener('change', () => switchMediaDevice('audio', setEls.micSelect.value));
if (setEls.camSelect) setEls.camSelect.addEventListener('change', () => switchMediaDevice('video', setEls.camSelect.value));
if (setEls.speakerSelect) {
  setEls.speakerSelect.addEventListener('change', () => {
    const sinkId = setEls.speakerSelect.value;
    document.querySelectorAll('audio, .video-tile:not(.local) video').forEach((el) => {
      if (typeof el.setSinkId === 'function' && sinkId) {
        el.setSinkId(sinkId).catch(() => {});
      }
    });
    showToast('Speaker output updated.');
  });
}
if (setEls.mirrorCheckbox) {
  setEls.mirrorCheckbox.addEventListener('change', () => {
    document.body.classList.toggle('no-mirror', !setEls.mirrorCheckbox.checked);
  });
}
if (setEls.recPermCheckbox) {
  setEls.recPermCheckbox.addEventListener('change', () => {
    if (state.isHost && state.roomId) {
      socket.emit('host-toggle-record-perm');
    }
  });
}
if (setEls.recPermBtn) {
  setEls.recPermBtn.addEventListener('click', () => {
    if (state.isHost && state.roomId) {
      socket.emit('host-toggle-record-perm');
    }
  });
}

const wrToggleBtn = $('toggleWaitingRoomBtn');
if (wrToggleBtn) {
  wrToggleBtn.addEventListener('click', () => {
    if (state.isHost && state.roomId) socket.emit('host-toggle-waiting-room');
  });
}
const wrSettingsChk = $('waitingRoomSettingsCheckbox');
if (wrSettingsChk) {
  wrSettingsChk.addEventListener('change', () => {
    if (state.isHost && state.roomId) socket.emit('host-toggle-waiting-room');
  });
}
const admitAllBtnEl = $('admitAllBtn');
if (admitAllBtnEl) {
  admitAllBtnEl.addEventListener('click', () => {
    if (state.isHost && state.roomId) socket.emit('host-admit-all');
  });
}
const cancelWaitingBtnEl = $('cancelWaitingBtn');
if (cancelWaitingBtnEl) {
  cancelWaitingBtnEl.addEventListener('click', () => {
    socket.emit('leave-waiting-room');
    const overlay = $('waitingRoomOverlay');
    if (overlay) overlay.classList.add('hidden');
  });
}

// ========== JOIN BEEP, BACKGROUND BLUR, MEETING PROFILE & DOWNLOAD PERMISSION ==========
function playJoinBeep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.setValueAtTime(880, now + 0.11);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.35);
    setTimeout(() => ctx.close().catch(() => {}), 500);
  } catch {}
}

// ========== REAL AI BACKGROUND BLUR & VIRTUAL BACKGROUND IMAGE (SENT TO EVERYONE) ==========
let bgMode = localStorage.getItem('walmeet_bg_mode') || 'none'; // 'none' | 'blur' | 'preset-office' | 'preset-dark' | 'custom'
let customBgDataUrl = localStorage.getItem('walmeet_bg_image') || '';
let customBgImg = null;
let segInstance = null;
let segSourceVideo = null;
let segCanvas = null;
let segCtx = null;
let segRafId = null;
let segRunning = false;
let segProcessedStream = null;
let rawCameraTrack = null;

if (customBgDataUrl) {
  const img = new Image();
  img.onload = () => { customBgImg = img; };
  img.src = customBgDataUrl;
}

function updateBgButtonsUI() {
  const active = bgMode !== 'none';
  const b1 = $('previewBlurBtn');
  const b2 = $('toggleBlurMeetingBtn');
  const sel = $('bgEffectSelect');
  if (b1) b1.classList.toggle('blur-active', active);
  if (b2) b2.classList.toggle('blur-active', active);
  if (sel) sel.value = bgMode;
}

async function replaceOutgoingVideoTrack(newTrack) {
  if (!newTrack) return;

  // Update preview & local tile video
  if (els.lobbyView && !els.lobbyView.classList.contains('hidden')) {
    const pStream = new MediaStream([newTrack]);
    els.previewVideo.srcObject = pStream;
  }
  const localTile = document.getElementById(`tile-${socket.id}`);
  if (localTile && !state.isSharingScreen) {
    const v = localTile.querySelector('video');
    if (v) v.srcObject = new MediaStream([newTrack]);
  }

  // Replace on P2P WebRTC peers
  state.peers.forEach((pc) => {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) sender.replaceTrack(newTrack).catch(() => {});
  });

  // Replace on LiveKit SFU so everyone sees the blurred / custom background!
  if (state.usingLiveKit && state.livekitRoom && window.LivekitClient) {
    try {
      const lp = state.livekitRoom.localParticipant;
      const LK = window.LivekitClient;
      const camPub = lp.getTrackPublication(LK.Track.Source.Camera);
      if (camPub && camPub.track && typeof camPub.track.replaceTrack === 'function') {
        await camPub.track.replaceTrack(newTrack);
      } else {
        if (camPub && camPub.track) {
          await lp.unpublishTrack(camPub.track, false);
        }
        await lp.publishTrack(newTrack, { source: LK.Track.Source.Camera });
      }
    } catch (err) {
      console.warn('LiveKit BG track replace error:', err);
    }
  }
}

function drawVirtualBackground(ctx, w, h) {
  if (bgMode === 'custom' && customBgImg) {
    ctx.drawImage(customBgImg, 0, 0, w, h);
    return;
  }
  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (bgMode === 'preset-dark') {
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e293b');
  } else {
    grad.addColorStop(0, '#1d4ed8');
    grad.addColorStop(0.5, '#0284c7');
    grad.addColorStop(1, '#0f172a');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

async function stopBgSegmentation(restoreRaw = true) {
  segRunning = false;
  if (segRafId) {
    cancelAnimationFrame(segRafId);
    segRafId = null;
  }
  if (segSourceVideo) {
    try { segSourceVideo.pause(); } catch {}
    segSourceVideo.srcObject = null;
  }
  if (segProcessedStream) {
    segProcessedStream.getTracks().forEach((t) => t.stop());
    segProcessedStream = null;
  }
  if (restoreRaw && rawCameraTrack && rawCameraTrack.readyState === 'live') {
    await replaceOutgoingVideoTrack(rawCameraTrack);
  }
}

async function startBgSegmentation() {
  if (bgMode === 'none') {
    await stopBgSegmentation(true);
    return;
  }

  if (!window.SelfieSegmentation) {
    showToast('AI Background engine is still loading. Please try again in a second.');
    return;
  }

  const camTrack = rawCameraTrack || (state.localStream && state.localStream.getVideoTracks()[0]);
  if (!camTrack) {
    showToast('Turn on your camera to use Background Blur / Image.');
    return;
  }
  rawCameraTrack = camTrack;

  await stopBgSegmentation(false);

  if (!segCanvas) {
    segCanvas = document.createElement('canvas');
    segCanvas.width = 640;
    segCanvas.height = 480;
    segCtx = segCanvas.getContext('2d');
  }

  if (!segSourceVideo) {
    segSourceVideo = document.createElement('video');
    segSourceVideo.muted = true;
    segSourceVideo.playsInline = true;
  }
  segSourceVideo.srcObject = new MediaStream([camTrack]);
  await segSourceVideo.play().catch(() => {});

  if (!segInstance) {
    segInstance = new window.SelfieSegmentation({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`
    });
    segInstance.setOptions({ modelSelection: 1 });
    segInstance.onResults((results) => {
      if (!segRunning || !segCtx || !results.image) return;
      const w = segCanvas.width;
      const h = segCanvas.height;

      segCtx.save();
      segCtx.clearRect(0, 0, w, h);

      // 1) Draw person mask
      segCtx.drawImage(results.segmentationMask, 0, 0, w, h);

      // 2) Keep ONLY the sharp person inside the mask
      segCtx.globalCompositeOperation = 'source-in';
      segCtx.drawImage(results.image, 0, 0, w, h);

      // 3) Draw blurred or virtual background BEHIND the sharp person
      segCtx.globalCompositeOperation = 'destination-over';
      if (bgMode === 'blur') {
        segCtx.filter = 'blur(12px)';
        segCtx.drawImage(results.image, 0, 0, w, h);
        segCtx.filter = 'none';
      } else {
        drawVirtualBackground(segCtx, w, h);
      }

      segCtx.restore();
    });
  }

  segRunning = true;
  segProcessedStream = segCanvas.captureStream(24);
  const processedTrack = segProcessedStream.getVideoTracks()[0];
  await replaceOutgoingVideoTrack(processedTrack);

  let busy = false;
  const processFrame = async () => {
    if (!segRunning) return;
    if (!busy && segSourceVideo && segSourceVideo.readyState >= 2) {
      busy = true;
      try {
        await segInstance.send({ image: segSourceVideo });
      } catch {}
      busy = false;
    }
    segRafId = requestAnimationFrame(processFrame);
  };
  processFrame();
}

async function setBgMode(newMode) {
  bgMode = newMode;
  localStorage.setItem('walmeet_bg_mode', bgMode);
  updateBgButtonsUI();
  if (bgMode === 'none') {
    await stopBgSegmentation(true);
    showToast('Background effect turned off.');
  } else {
    await startBgSegmentation();
    showToast(bgMode === 'blur'
      ? '🌫 AI Background Blur enabled (visible to everyone!).'
      : '🖼 Virtual Background applied (visible to everyone!).');
  }
}

function toggleBgBlur() {
  if (bgMode === 'none') setBgMode('blur');
  else setBgMode('none');
}

const previewBlurBtn = $('previewBlurBtn');
const meetingBlurBtn = $('toggleBlurMeetingBtn');
const bgEffectSelect = $('bgEffectSelect');
const bgImageInput = $('bgImageInput');
if (previewBlurBtn) previewBlurBtn.addEventListener('click', toggleBgBlur);
if (meetingBlurBtn) meetingBlurBtn.addEventListener('click', toggleBgBlur);
if (bgEffectSelect) {
  bgEffectSelect.addEventListener('change', () => setBgMode(bgEffectSelect.value));
}
if (bgImageInput) {
  bgImageInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        c.width = 640;
        c.height = 480;
        c.getContext('2d').drawImage(img, 0, 0, 640, 480);
        customBgDataUrl = c.toDataURL('image/jpeg', 0.82);
        localStorage.setItem('walmeet_bg_image', customBgDataUrl);
        customBgImg = new Image();
        customBgImg.onload = () => setBgMode('custom');
        customBgImg.src = customBgDataUrl;
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

const openProfileMeetingBtn = $('openProfileMeetingBtn');
if (openProfileMeetingBtn) openProfileMeetingBtn.addEventListener('click', openProfileModal);

const dlPermChk = $('allowParticipantDownloadCheckbox');
if (dlPermChk) {
  dlPermChk.addEventListener('change', () => {
    if (state.isHost && state.roomId) {
      socket.emit('host-toggle-download-perm');
    }
  });
}

const sharePermChk = $('allowParticipantShareCheckbox');
if (sharePermChk) {
  sharePermChk.addEventListener('change', () => {
    if (state.isHost && state.roomId) {
      socket.emit('host-toggle-share-perm');
    }
  });
}

// ========== SOFTWARE UPDATE CHECK (FROM GITHUB) ==========
const checkUpdateBtn = $('checkUpdateBtn');
const applyUpdateBtn = $('applyUpdateBtn');
const updateStatusText = $('updateStatusText');
const appVersionBadge = $('appVersionBadge');

async function checkForSoftwareUpdate() {
  if (!updateStatusText) return;
  updateStatusText.textContent = 'Checking GitHub for updates...';
  try {
    const res = await fetch('/api/check-update');
    const data = await res.json();
    if (appVersionBadge && data.currentVersion) {
      appVersionBadge.textContent = `v${data.currentVersion}`;
    }
    if (!data.latest) {
      updateStatusText.textContent = data.note || 'Up to date.';
      if (applyUpdateBtn) applyUpdateBtn.classList.add('hidden');
      return;
    }
    const dt = data.latest.date ? new Date(data.latest.date).toLocaleString('en-GB', { hour12: true }) : '';
    if (data.updateAvailable) {
      updateStatusText.innerHTML = `<span style="color:#6ee7b7;">✅ Update available on GitHub!</span> (${escapeHtml(data.latest.shortSha)} — ${escapeHtml(data.latest.message)} ${dt ? '• ' + escapeHtml(dt) : ''})`;
      if (applyUpdateBtn) applyUpdateBtn.classList.remove('hidden');
    } else {
      updateStatusText.innerHTML = `✅ Latest version (${escapeHtml(data.latest.shortSha)}${data.latest.message ? ' — ' + escapeHtml(data.latest.message) : ''}). <a href="${escapeHtml(data.latest.url)}" target="_blank" rel="noopener" style="color:#7dd3fc;">Open GitHub</a>`;
      if (applyUpdateBtn) applyUpdateBtn.classList.remove('hidden');
    }
  } catch {
    updateStatusText.textContent = 'Could not check updates right now.';
  }
}

async function applyLatestUpdate() {
  if (latestCommitSha) localStorage.setItem('walmeet_seen_commit', latestCommitSha);
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {}
  window.location.reload();
}

if (checkUpdateBtn) checkUpdateBtn.addEventListener('click', checkForSoftwareUpdate);
if (applyUpdateBtn) applyUpdateBtn.addEventListener('click', applyLatestUpdate);

// Auto update notification banner (checks on startup for APK, EXE & Web)
const updateBanner = $('updateBanner');
const updateBannerTitle = $('updateBannerTitle');
const updateBannerMsg = $('updateBannerMsg');
const bannerUpdateNowBtn = $('bannerUpdateNowBtn');
const bannerDismissBtn = $('bannerDismissBtn');
let latestCommitSha = '';

async function autoCheckUpdateOnLoad() {
  try {
    const res = await fetch('/api/check-update');
    if (!res.ok) return;
    const data = await res.json();
    if (!data || !data.latest || !data.latest.shortSha) return;

    latestCommitSha = data.latest.shortSha;
    const seenSha = localStorage.getItem('walmeet_seen_commit');

    // First-ever visit: store current commit silently without spamming banner
    if (!seenSha) {
      localStorage.setItem('walmeet_seen_commit', latestCommitSha);
      return;
    }

    if (data.updateAvailable || seenSha !== latestCommitSha) {
      if (updateBannerTitle) updateBannerTitle.textContent = `🚀 New Update Ready (${latestCommitSha})`;
      if (updateBannerMsg) updateBannerMsg.textContent = data.latest.message || 'Tap Update Now to load the latest version.';
      if (updateBanner) updateBanner.classList.remove('hidden');
      playJoinBeep();
    }
  } catch {}
}

if (bannerUpdateNowBtn) {
  bannerUpdateNowBtn.addEventListener('click', () => {
    if (latestCommitSha) localStorage.setItem('walmeet_seen_commit', latestCommitSha);
    applyLatestUpdate();
  });
}

if (bannerDismissBtn) {
  bannerDismissBtn.addEventListener('click', () => {
    if (latestCommitSha) localStorage.setItem('walmeet_seen_commit', latestCommitSha);
    if (updateBanner) updateBanner.classList.add('hidden');
  });
}

// Check shortly after launch (works automatically inside Android APK, Windows EXE & Web)
setTimeout(autoCheckUpdateOnLoad, 2200);

// ========== HRMS DIRECTORY IMPORT & AI MEETING MINUTES (GEMINI) ==========
const hrmsCsvInput = $('hrmsCsvInput');
const hrmsCountLabel = $('hrmsCountLabel');
const integrationsBadge = $('integrationsBadge');

async function loadIntegrationsStatus() {
  try {
    const res = await fetch('/api/integrations/status');
    if (!res.ok) return;
    const st = await res.json();
    if (hrmsCountLabel) hrmsCountLabel.textContent = `${st.hrmsDirectoryCount || 0} employees`;
    if (integrationsBadge) {
      const parts = [
        `Gemini: ${st.geminiConfigured ? '✅' : '⚠'}`,
        `SMTP: ${st.smtpConfigured ? '✅' : '⚠'}`,
        `HRMS API: ${st.hrmsApiConfigured ? '✅' : 'CSV'}`
      ];
      integrationsBadge.textContent = parts.join(' • ');
    }
  } catch {}
}

if (hrmsCsvInput) {
  hrmsCsvInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const res = await fetch('/api/hrms/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ csvText: String(reader.result || '') })
        });
        const data = await res.json();
        if (res.ok) {
          showToast(`✅ Imported ${data.added} employees (Total: ${data.total}).`);
          loadIntegrationsStatus();
        } else {
          showToast('Could not import HRMS CSV.');
        }
      } catch {
        showToast('Failed to upload HRMS CSV.');
      }
    };
    reader.readAsText(file);
  });
}

const aiModal = $('aiMinutesModal');
const openAiMinutesBtn = $('openAiMinutesBtn');
const closeAiMinutesModal = $('closeAiMinutesModal');
const cancelAiMinutesBtn = $('cancelAiMinutesBtn');
const generateMinutesBtn = $('generateMinutesBtn');
const aiMinutesMediaInput = $('aiMinutesMediaInput');
const aiMinutesNotes = $('aiMinutesNotes');
const aiMinutesExtraIds = $('aiMinutesExtraIds');
const aiMinutesSendEmailChk = $('aiMinutesSendEmailChk');
const aiMinutesStatus = $('aiMinutesStatus');
const aiMinutesOutput = $('aiMinutesOutput');

function openAiModal() {
  if (!aiModal) return;
  aiMinutesStatus.classList.add('hidden');
  aiMinutesOutput.classList.add('hidden');
  aiModal.classList.remove('hidden');
}

function closeAiModal() {
  if (aiModal) aiModal.classList.add('hidden');
}

if (openAiMinutesBtn) openAiMinutesBtn.addEventListener('click', openAiModal);
if (closeAiMinutesModal) closeAiMinutesModal.addEventListener('click', closeAiModal);
if (cancelAiMinutesBtn) cancelAiMinutesBtn.addEventListener('click', closeAiModal);
if (aiModal) aiModal.querySelector('.modal-backdrop').addEventListener('click', closeAiModal);

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

if (generateMinutesBtn) {
  generateMinutesBtn.addEventListener('click', async () => {
    if (!state.roomId) return;
    aiMinutesStatus.classList.remove('hidden');
    aiMinutesStatus.textContent = 'Generating AI Meeting Minutes with Gemini... please wait.';
    generateMinutesBtn.disabled = true;

    try {
      let mediaBase64 = '';
      let mediaMimeType = '';
      const file = aiMinutesMediaInput && aiMinutesMediaInput.files && aiMinutesMediaInput.files[0];
      if (file) {
        if (file.size > 20 * 1024 * 1024) {
          aiMinutesStatus.textContent = '⚠ Video/audio file is too large (max ~20 MB for inline Gemini API). Try audio-only (.mp3/.webm) or paste notes.';
          generateMinutesBtn.disabled = false;
          return;
        }
        mediaBase64 = await readFileAsBase64(file);
        mediaMimeType = file.type || 'video/webm';
      }

      const res = await fetch(`/api/meetings/${encodeURIComponent(state.roomId)}/minutes-and-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: state.roomId,
          notes: aiMinutesNotes ? aiMinutesNotes.value.trim() : '',
          extraIds: aiMinutesExtraIds ? aiMinutesExtraIds.value.trim() : '',
          sendEmails: aiMinutesSendEmailChk ? aiMinutesSendEmailChk.checked : true,
          mediaBase64,
          mediaMimeType
        })
      });
      const data = await res.json();
      if (!res.ok) {
        aiMinutesStatus.textContent = `⚠ ${data.error || 'Could not generate minutes.'}`;
        generateMinutesBtn.disabled = false;
        return;
      }

      aiMinutesOutput.value = data.minutes || '';
      aiMinutesOutput.classList.remove('hidden');
      if (data.emailResult && data.emailResult.sent) {
        aiMinutesStatus.textContent = `✅ Minutes generated & emailed to ${data.emailResult.count} attendee(s)!`;
      } else {
        aiMinutesStatus.textContent = `✅ Minutes generated! (Email: ${data.emailResult ? data.emailResult.reason : 'skipped'})`;
      }
    } catch (err) {
      aiMinutesStatus.textContent = `⚠ Request failed: ${err.message}`;
    } finally {
      generateMinutesBtn.disabled = false;
    }
  });
}

setTimeout(loadIntegrationsStatus, 1000);

// Start app
updateBgButtonsUI();
initLobby();
loadProfile();
loadSchedules();
