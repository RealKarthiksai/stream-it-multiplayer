const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, shell } = require('electron');

let runningServer = null;
let mainWindow = null;

function resolvePaths() {
  const appRoot = app.getAppPath();
  const resourcesDir = app.isPackaged ? process.resourcesPath : appRoot;
  const dataDir = app.getPath('userData');
  return { appRoot, resourcesDir, dataDir };
}

async function startEmbeddedServer() {
  const { appRoot, resourcesDir, dataDir } = resolvePaths();
  process.env.PULSE_PACKAGED = app.isPackaged ? '1' : '0';
  process.env.PULSE_RESOURCES_DIR = resourcesDir;
  process.env.PULSE_DATA_DIR = dataDir;

  const appModulePath = path.join(appRoot, 'dist', 'server', 'server', 'app.js');
  const { createGameServer } = await import(pathToFileURL(appModulePath).href);

  const server = await createGameServer({
    port: Number(process.env.PORT || 3000),
    httpsPort: Number(process.env.HTTPS_PORT || 3443),
    enableHttps: process.env.DISABLE_HTTPS !== '1',
    defaultProtocol: process.env.DEFAULT_PROTOCOL === 'http' ? 'http' : 'https',
    host: '0.0.0.0',
    allowPortFallback: true,
    useViteDev: false,
    serveStatic: true,
    resourcesDir,
    dataDir,
    logFilePath: path.join(dataDir, 'logs', 'server.log'),
  });

  return server;
}

function createWindow(hostUrl) {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: '#090c14',
    title: 'Pulse Arena',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  void win.loadURL(hostUrl);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  return win;
}

app.whenReady().then(async () => {
  try {
    runningServer = await startEmbeddedServer();
    mainWindow = createWindow(`http://127.0.0.1:${runningServer.port}/`);
  } catch (err) {
    console.error('Failed to start Pulse Arena server inside Electron:', err);
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && runningServer) {
      mainWindow = createWindow(`http://127.0.0.1:${runningServer.port}/`);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

let quitting = false;
app.on('before-quit', async (event) => {
  if (quitting || !runningServer) return;
  event.preventDefault();
  quitting = true;
  try {
    await runningServer.close();
  } finally {
    runningServer = null;
    app.quit();
  }
});
