const { app, BrowserWindow, session, shell } = require('electron');
const path = require('path');
const http = require('http');

let mainWindow = null;
let serverStarted = false;

function startEmbeddedServer() {
  return new Promise((resolve) => {
    // Check if port 3000 is already running WALMEET
    const req = http.get('http://127.0.0.1:3000/api/rooms', (res) => {
      res.resume();
      resolve('http://127.0.0.1:3000');
    });
    req.on('error', () => {
      if (!serverStarted) {
        serverStarted = true;
        require(path.join(__dirname, 'server.js'));
      }
      setTimeout(() => resolve('http://127.0.0.1:3000'), 800);
    });
    req.setTimeout(600, () => {
      req.destroy();
      if (!serverStarted) {
        serverStarted = true;
        require(path.join(__dirname, 'server.js'));
      }
      setTimeout(() => resolve('http://127.0.0.1:3000'), 800);
    });
  });
}

async function createWindow() {
  const url = await startEmbeddedServer();

  // Auto-grant camera, microphone, and display capture permissions inside WALMEET
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const allowed = ['media', 'mediaKeySystem', 'display-capture', 'notifications', 'clipboard-read'];
    callback(allowed.includes(permission));
  });

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 800,
    minHeight: 600,
    title: 'WALMEET — ভিডিও মিটিং, অটো স্ন্যাপশট ও অ্যাটেনডেন্স',
    backgroundColor: '#0b0f19',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadURL(url);

  // Open external links in default browser
  mainWindow.webContents.setWindowOpenHandler(({ url: targetUrl }) => {
    if (targetUrl.startsWith('http://127.0.0.1:3000') || targetUrl.startsWith('http://localhost:3000')) {
      return { action: 'allow' };
    }
    shell.openExternal(targetUrl);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (mainWindow === null) {
    createWindow();
  }
});
