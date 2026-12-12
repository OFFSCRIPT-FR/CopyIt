import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron';
import updaterPkg from 'electron-updater';
import { startCopyItServer } from '../src/server/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const INSTALL_COUNTER_URL =
  process.env.COPYIT_INSTALL_COUNTER_URL ||
  'https://abacus.jasoncameron.dev/hit/copyit-offscript-fr/unique-installs';

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let mainWindow = null;
let splashWindow = null;
let serverHandle = null;
let manualUpdateCheck = false;
let updaterInstance = null;

function sendUpdateStatus(payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('copyit:update-status', {
      ...payload,
      manual: manualUpdateCheck
    });
  }
}

function getAutoUpdater() {
  if (!updaterInstance) {
    updaterInstance = updaterPkg.autoUpdater;
    const cfg = readUserDataConfigSync();
    updaterInstance.autoDownload = false;
    updaterInstance.autoInstallOnAppQuit = true;
    updaterInstance.allowPrerelease = cfg?.updates?.releaseChannel === 'beta';

    updaterInstance.on('checking-for-update', () => {
      sendUpdateStatus({ state: 'checking' });
    });
    updaterInstance.on('update-available', (info) => {
      sendUpdateStatus({
        state: 'available',
        version: info?.version || '',
        releaseName: info?.releaseName || ''
      });
    });
    updaterInstance.on('update-not-available', (info) => {
      sendUpdateStatus({
        state: 'not-available',
        version: info?.version || app.getVersion()
      });
    });
    updaterInstance.on('download-progress', (progress) => {
      sendUpdateStatus({
        state: 'downloading',
        percent: Math.round(Number(progress?.percent) || 0)
      });
    });
    updaterInstance.on('update-downloaded', (info) => {
      sendUpdateStatus({
        state: 'downloaded',
        version: info?.version || ''
      });
    });
    updaterInstance.on('before-quit-for-update', () => {
      isQuittingForUpdate = true;
      void cleanupBeforeQuit();
    });
    updaterInstance.on('error', (err) => {
      sendUpdateStatus({
        state: 'error',
        message: err?.message || String(err)
      });
    });
  }
  return updaterInstance;
}

async function recordUniqueInstallOnce() {
  if (!app.isPackaged) return;
  const flagPath = path.join(app.getPath('userData'), '.installed');
  if (fs.existsSync(flagPath)) return;

  try {
    const res = await fetch(INSTALL_COUNTER_URL, {
      method: 'GET',
      signal: AbortSignal.timeout(4500)
    });
    if (res.ok) {
      await fsp.mkdir(path.dirname(flagPath), { recursive: true });
      await fsp.writeFile(
        flagPath,
        JSON.stringify({ version: app.getVersion(), installedAt: new Date().toISOString() }),
        'utf8'
      );
    }
  } catch {
    // Non-blocking silent install ping; retries on next packaged launch until acknowledged
  }
}

function getIconPath() {
  const ico = path.join(ROOT_DIR, 'build', 'icon.ico');
  if (fs.existsSync(ico)) return ico;
  return path.join(ROOT_DIR, 'public', 'logo.png');
}

function getUserDataConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function getLegacyDesktopConfigPath() {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function readUserDataConfigSync() {
  const cfgPath = getUserDataConfigPath();
  if (!fs.existsSync(cfgPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(cfgPath, 'utf8')) || {};
  } catch {
    return {};
  }
}

function readConfiguredDataDir() {
  const userData = app.getPath('userData');
  const cfg = readUserDataConfigSync();
  if (cfg?.defaultWorkspaceDir && typeof cfg.defaultWorkspaceDir === 'string') {
    return cfg.defaultWorkspaceDir;
  }

  try {
    const legacyCfgPath = getLegacyDesktopConfigPath();
    if (fs.existsSync(legacyCfgPath)) {
      const legacy = JSON.parse(fs.readFileSync(legacyCfgPath, 'utf8'));
      if (legacy?.dataDir && typeof legacy.dataDir === 'string') {
        return legacy.dataDir;
      }
    }
  } catch {}

  // Preserve existing v1.3.x clones stored directly in userData without disrupting upgrades
  if (fs.existsSync(path.join(userData, 'history.json')) || fs.existsSync(path.join(userData, 'clones'))) {
    return userData;
  }

  // Fresh install default in ~/Documents/CopyIt-Clones (strictly outside NSIS program install dir)
  try {
    return path.join(app.getPath('documents'), 'CopyIt-Clones');
  } catch {
    return userData;
  }
}

async function saveConfiguredDataDir(dataDir) {
  const legacyCfgPath = getLegacyDesktopConfigPath();
  await fsp.mkdir(path.dirname(legacyCfgPath), { recursive: true });
  await fsp.writeFile(legacyCfgPath, JSON.stringify({ dataDir }, null, 2), 'utf8');

  const userCfgPath = getUserDataConfigPath();
  const current = readUserDataConfigSync();
  await fsp.writeFile(
    userCfgPath,
    JSON.stringify({ ...current, defaultWorkspaceDir: dataDir }, null, 2),
    'utf8'
  );
}

let updateShutdownDone = false;
let isQuittingForUpdate = false;

async function cleanupBeforeQuit() {
  if (updateShutdownDone) return;
  updateShutdownDone = true;
  try {
    await serverHandle?.shutdownChildren?.();
  } catch {}
  if (serverHandle?.server) {
    try {
      serverHandle.server.closeAllConnections?.();
      serverHandle.server.close();
    } catch {}
  }
  if (isQuittingForUpdate) {
    try {
      if (splashWindow && !splashWindow.isDestroyed()) splashWindow.destroy();
    } catch {}
    try {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    } catch {}
  }
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 420,
    height: 300,
    frame: false,
    resizable: false,
    movable: true,
    center: true,
    backgroundColor: '#050507',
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
    backgroundColor: '#050507',
    icon: getIconPath(),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Launch both local live previews (http://127.0.0.1:.../preview/...) and external links
    // in the system browser so WebGL/canvas clones run at full speed without Electron child-window lag.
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
    await serverHandle?.shutdownChildren?.();
    if (serverHandle?.server) {
      serverHandle.server.closeAllConnections?.();
      await new Promise((r) => serverHandle.server.close(r));
    }
    serverHandle = await startCopyItServer({
      port: oldPort,
      dataDir: chosenDir,
      userDataDir: app.getPath('userData')
    });
    if (mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(serverHandle.url);
    }
  } catch (err) {
    return { canceled: false, ok: false, error: err.message, dataDir: chosenDir };
  }

  return { canceled: false, ok: true, dataDir: chosenDir };
});

ipcMain.handle('copyit:update-check', async () => {
  manualUpdateCheck = true;
  if (!app.isPackaged) {
    sendUpdateStatus({ state: 'not-available', version: app.getVersion() });
    return { ok: true, packaged: false, version: app.getVersion() };
  }
  try {
    const cfg = readUserDataConfigSync();
    const updater = getAutoUpdater();
    updater.allowPrerelease = cfg?.updates?.releaseChannel === 'beta';
    const res = await updater.checkForUpdates();
    return { ok: true, updateInfo: res?.updateInfo || null };
  } catch (err) {
    sendUpdateStatus({ state: 'error', message: err?.message || String(err) });
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('copyit:update-download', async () => {
  manualUpdateCheck = true;
  if (!app.isPackaged) {
    return { ok: false, error: 'Updates require a packaged release build.' };
  }
  try {
    await getAutoUpdater().downloadUpdate();
    return { ok: true };
  } catch (err) {
    sendUpdateStatus({ state: 'error', message: err?.message || String(err) });
    return { ok: false, error: err?.message || String(err) };
  }
});

ipcMain.handle('copyit:update-install', async () => {
  if (!app.isPackaged) return false;
  isQuittingForUpdate = true;
  await cleanupBeforeQuit();
  setImmediate(() => {
    app.removeAllListeners('window-all-closed');
    getAutoUpdater().quitAndInstall(true, true);
  });
  return true;
});

app.whenReady().then(async () => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.offscript.copyit');
  }
  createSplashWindow();
  const initialDataDir = readConfiguredDataDir();
  const userDataDir = app.getPath('userData');
  serverHandle = await startCopyItServer({
    port: 3000,
    dataDir: initialDataDir,
    userDataDir
  });
  createMainWindow(serverHandle.url);

  void recordUniqueInstallOnce();
  const cfg = readUserDataConfigSync();
  const shouldAutoCheck = cfg?.updates?.autoCheckOnLaunch !== false;
  if (app.isPackaged && shouldAutoCheck) {
    setTimeout(() => {
      manualUpdateCheck = false;
      const updater = getAutoUpdater();
      updater.allowPrerelease = cfg?.updates?.releaseChannel === 'beta';
      updater.checkForUpdates().catch(() => {});
    }, 2500);
  }
});

app.on('before-quit', () => {
  void cleanupBeforeQuit();
});

app.on('window-all-closed', () => {
  if (isQuittingForUpdate) return;
  void cleanupBeforeQuit();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
