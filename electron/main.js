import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import { startCopyItServer } from '../src/server/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let splashWindow = null;
let serverHandle = null;

function getIconPath() {
  const ico = path.join(ROOT_DIR, 'build', 'icon.ico');
  if (fs.existsSync(ico)) return ico;
  return path.join(ROOT_DIR, 'public', 'logo.png');
}

function getDesktopConfigPath() {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function readConfiguredDataDir() {
  const defaultDir = app.getPath('userData');
  try {
    const cfgPath = getDesktopConfigPath();
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      if (cfg?.dataDir && typeof cfg.dataDir === 'string') {
        return cfg.dataDir;
      }
    }
  } catch {}
  return defaultDir;
}

async function saveConfiguredDataDir(dataDir) {
  const cfgPath = getDesktopConfigPath();
  await fsp.mkdir(path.dirname(cfgPath), { recursive: true });
  await fsp.writeFile(cfgPath, JSON.stringify({ dataDir }, null, 2), 'utf8');
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 300,
    frame: false,
    resizable: false,
    movable: true,
    center: true,
    backgroundColor: '#070709',
    icon: getIconPath(),
    show: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  splashWindow.loadFile(path.join(__dirname, 'splash.html')).catch(() => {});
  splashWindow.on('closed', () => {
    splashWindow = null;
  });
}

function createMainWindow(targetUrl) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#070709',
    icon: getIconPath(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:')) {
      return { action: 'allow' };
    }
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('copyit:maximized-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('copyit:maximized-changed', false);
  });

  mainWindow.once('ready-to-show', () => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.close();
    }
    mainWindow?.show();
    mainWindow?.focus();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL(targetUrl).catch(() => {});
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

ipcMain.handle('copyit:minimize', () => {
  mainWindow?.minimize();
});

ipcMain.handle('copyit:maximize-toggle', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) {
    mainWindow.unmaximize();
    return false;
  }
  mainWindow.maximize();
  return true;
});

ipcMain.handle('copyit:close', () => {
  mainWindow?.close();
});

ipcMain.handle('copyit:is-maximized', () => {
  return Boolean(mainWindow?.isMaximized());
});

ipcMain.handle('copyit:get-version', () => {
  return app.getVersion();
});

ipcMain.handle('copyit:notify', (_event, { title, body } = {}) => {
  try {
    if (Notification.isSupported()) {
      const n = new Notification({
        title: String(title || 'CopyIt'),
        body: String(body || ''),
        icon: getIconPath()
      });
      n.on('click', () => {
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      });
      n.show();
      return true;
    }
  } catch {}
  return false;
});

ipcMain.handle('copyit:pick-folder', async () => {
  if (!mainWindow) return { canceled: true };
  const currentDir = serverHandle?.dataDir || readConfiguredDataDir();
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose CopyIt Clones Save Folder',
    defaultPath: currentDir,
    properties: ['openDirectory', 'createDirectory']
  });

  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return { canceled: true };
  }

  const chosenDir = result.filePaths[0];
  await saveConfiguredDataDir(chosenDir);

  try {
    const oldPort = serverHandle?.port || 3000;
    if (serverHandle?.server) {
      await new Promise((r) => serverHandle.server.close(r));
    }
    serverHandle = await startCopyItServer({ port: oldPort, dataDir: chosenDir });
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(serverHandle.url);
    }
  } catch (err) {
    return { canceled: false, ok: false, error: err.message, dataDir: chosenDir };
  }

  return { canceled: false, ok: true, dataDir: chosenDir };
});

app.whenReady().then(async () => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.offscript.copyit');
  }
  createSplashWindow();
  const initialDataDir = readConfiguredDataDir();
  serverHandle = await startCopyItServer({ port: 3000, dataDir: initialDataDir });
  createMainWindow(serverHandle.url);
});

app.on('window-all-closed', () => {
  if (serverHandle?.server) {
    try {
      serverHandle.server.close();
    } catch {}
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
