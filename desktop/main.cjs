/**
 * Skyforge desktop shell.
 * ---------------------------------------------------------------------------
 * Electron window plus the existing server.mjs, so the installed app is the
 * same code that runs under `npm start` -- not a second implementation that
 * drifts.
 *
 * Three decisions worth knowing:
 *
 * 1. The server runs in Electron's own Node through utilityProcess.fork(), so
 *    the user installs no Node runtime. Electron 32+ ships Node 20+; this app
 *    targets a build with Node 22 to match the project's `engines`.
 * 2. The port is chosen at runtime. Hardcoding 8787 means the second launch, or
 *    any machine already using that port, binds nothing and silently serves the
 *    older process -- a failure mode this project has already been bitten by.
 * 3. The ~3 GB of engines live in %LOCALAPPDATA%, not in the app bundle, so an
 *    app update is a small download and uninstalling the app does not throw
 *    away someone's reconstructions.
 */

const { app, BrowserWindow, shell, ipcMain, dialog, utilityProcess } = require('electron');
const { createServer } = require('node:net');
const { installEngines } = require('./installer.cjs');
const { existsSync, mkdirSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { join } = require('node:path');

const isPackaged = app.isPackaged;
// In a packaged build the app's own files are unpacked beside the asar so the
// server can spawn real executables from them.
//
// This is 'app.asar.unpacked', NOT 'app'. electron-builder puts asarUnpack
// files in resources/app.asar.unpacked; resources/app only ever existed here
// because extraResources copies the demo sample into it, which is precisely
// why pointing at it looked plausible. With the wrong root, utilityProcess
// forks a server.mjs that is not there, the health poll never succeeds, and
// the packaged app hangs and then dies in an error box -- while the
// unpackaged dev run, which takes the other branch, works perfectly.
const appRoot = isPackaged ? join(process.resourcesPath, 'app.asar.unpacked') : join(__dirname, '..');

// LocalAppData, NOT getPath('appData').
//
// Electron's 'appData' is Roaming on Windows. Putting 1.1 GB of engines and tens
// of GB of reconstruction workspaces in a roaming profile would try to
// synchronise all of it on a domain-joined machine, which is exactly the kind of
// thing that gets software banned from a company laptop. This data is
// machine-local by nature.
const userRoot = join(
  process.env.LOCALAPPDATA || app.getPath('userData'),
  'Skyforge',
);
const enginesRoot = join(userRoot, 'engines');
const runtimeRoot = join(userRoot, 'runtime');

let serverProcess = null;
let window = null;
let serverPort = 0;

/** A free port, asked of the OS rather than guessed. */
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

/** True once the engine tree holds the binaries the pipeline needs. */
function enginesInstalled() {
  return ['ffmpeg/bin/ffmpeg.exe', 'colmap/bin/colmap.exe', 'openmvs/DensifyPointCloud.exe']
    .every((relative) => existsSync(join(enginesRoot, ...relative.split('/'))));
}

async function startServer() {
  serverPort = await freePort();
  mkdirSync(runtimeRoot, { recursive: true });
  mkdirSync(enginesRoot, { recursive: true });

  serverProcess = utilityProcess.fork(join(appRoot, 'server.mjs'), [], {
    cwd: appRoot,
    stdio: 'pipe',
    env: {
      ...process.env,
      PORT: String(serverPort),
      // Both of these exist precisely so a packaged build can relocate them;
      // see lib/paths.mjs.
      SKYFORGE_ENGINES: enginesRoot,
      SKYFORGE_RUNTIME: runtimeRoot,
    },
  });

  serverProcess.stdout?.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`));
  serverProcess.stderr?.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));
  serverProcess.on('exit', (code) => {
    serverProcess = null;
    // A dead server means a dead app. Say so rather than leaving a blank window.
    if (!app.isQuittingSkyforge && window && !window.isDestroyed()) {
      dialog.showErrorBox(
        'Skyforge stopped',
        `The reconstruction service exited unexpectedly (code ${code}). Restart Skyforge to continue.`,
      );
    }
  });

  await waitForServer(`http://127.0.0.1:${serverPort}/api/health`);
}

/** Poll until the server answers, so the window never opens on a dead port. */
async function waitForServer(url, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch { /* not up yet */ }
    if (Date.now() > deadline) throw new Error(`the reconstruction service did not start within ${timeoutMs / 1000}s`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function createWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: '#080b10',
    show: false,
    title: 'Skyforge',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  window.once('ready-to-show', () => window.show());
  window.setMenuBarVisibility(false);

  // Anything that is not this app opens in the real browser, never in here.
  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });

  return window;
}

app.whenReady().then(async () => {
  try {
    await startServer();
  } catch (error) {
    dialog.showErrorBox('Skyforge could not start', String(error.message || error));
    app.quit();
    return;
  }

  createWindow();
  // The setup screen is a local file, so it works before anything is installed.
  if (!enginesInstalled()) {
    window.loadFile(join(__dirname, 'setup', 'setup.html'));
  } else {
    window.loadURL(`http://127.0.0.1:${serverPort}/`);
  }
});

ipcMain.handle('skyforge:paths', () => ({
  enginesRoot,
  runtimeRoot,
  port: serverPort,
  installed: enginesInstalled(),
  version: app.getVersion(),
}));

ipcMain.handle('skyforge:open-console', () => {
  if (window && !window.isDestroyed()) window.loadURL(`http://127.0.0.1:${serverPort}/`);
});

/**
 * Run the first-run download, reporting progress to the setup window.
 *
 * Guarded against a second concurrent install: two downloads writing the same
 * .part file would corrupt each other and fail the checksum, which would look
 * like a bad mirror rather than a double click.
 */
let installing = null;
ipcMain.handle('skyforge:install', async (event) => {
  if (installing) return installing;
  const manifest = require('./engines.manifest.json');
  installing = installEngines({
    manifest,
    enginesRoot,
    cacheDir: join(userRoot, 'cache'),
    report: (update) => {
      if (!event.sender.isDestroyed()) event.sender.send('skyforge:install-progress', update);
    },
  }).finally(() => { installing = null; });
  return installing;
});

ipcMain.handle('skyforge:reveal', (_event, target) => {
  const folder = target === 'engines' ? enginesRoot : runtimeRoot;
  shell.openPath(folder);
});

app.on('window-all-closed', () => app.quit());

app.on('before-quit', () => {
  app.isQuittingSkyforge = true;
  if (!serverProcess) return;

  // serverProcess.kill() stops the Node utility process and NOTHING ELSE. The
  // engines are its grandchildren, and on Windows an orphaned COLMAP or
  // OpenMVS keeps running with the GPU pinned and the job folder locked --
  // with the window gone there is no longer any UI to stop it. taskkill /T is
  // what actually walks the tree. It is spawned synchronously because once
  // before-quit returns the process is on its way out and an async kill would
  // not be delivered.
  const pid = serverProcess.pid;
  if (pid) {
    try {
      const taskkill = `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\taskkill.exe`;
      execFileSync(taskkill,
        ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 10000 });
    } catch {
      // Already dead, or taskkill unavailable: fall through to the plain kill.
    }
  }
  try { serverProcess.kill(); } catch { /* already gone */ }
  serverProcess = null;
});
