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

const { app, BrowserWindow, Menu, nativeTheme, session, shell, ipcMain, dialog, utilityProcess } = require('electron');
const { createServer } = require('node:net');
const { installEngines } = require('./installer.cjs');
const { changedFiles } = require('./integrity.cjs');
const { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync } = require('node:fs');
const { execFileSync } = require('node:child_process');
const { homedir } = require('node:os');
const { dirname, join } = require('node:path');

const isPackaged = app.isPackaged;
const isMac = process.platform === 'darwin';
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
// On a Mac it is ~/Library/Application Support/Skyforge.
const userRoot = join(
  isMac ? app.getPath('appData') : process.env.LOCALAPPDATA || app.getPath('userData'),
  'Skyforge',
);

// Portable layout: an `engines` folder sitting next to Skyforge.exe means the
// engines were shipped with the app, so nothing is downloaded and the projects
// stay in that same folder. The NSIS install never has one and keeps using
// LocalAppData, which survives updates and reinstalls -- so the first-run
// download happens once per machine, not once per version.
const portableRoot = isPackaged && !isMac && existsSync(join(dirname(process.execPath), 'engines'))
  ? dirname(process.execPath)
  : null;
const enginesRoot = join(portableRoot || userRoot, 'engines');
const runtimeRoot = portableRoot ? join(portableRoot, 'projects') : join(userRoot, 'runtime');

// Nobody publishes FFmpeg or COLMAP programs for Macs that stand on their own, so
// the Mac app carries both (tools/mac/build-engines.sh). OpenMVS is downloaded
// from its publisher on first start, as on Windows.
const macEngines = join(process.resourcesPath, 'engines');
const bundledEngines = isMac && isPackaged ? {
  FFMPEG_PATH: join(macEngines, 'ffmpeg', 'bin', 'ffmpeg'),
  FFPROBE_PATH: join(macEngines, 'ffmpeg', 'bin', 'ffprobe'),
  COLMAP_PATH: join(macEngines, 'colmap', 'bin', 'colmap'),
} : {};
const engineManifest = () => (isMac ? require('./engines.manifest.mac.json') : require('./engines.manifest.json'));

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
  if (isMac) return existsSync(join(enginesRoot, 'openmvs', 'DensifyPointCloud'));
  return ['ffmpeg/bin/ffmpeg.exe', 'colmap/bin/colmap.exe', 'openmvs/DensifyPointCloud.exe']
    .every((relative) => existsSync(join(enginesRoot, ...relative.split('/'))));
}

/**
 * Put any bundled COLMAP models where COLMAP looks for them.
 *
 * COLMAP fetches its ALIKED, LightGlue and vocabulary-tree files on first use
 * into ~/.cache/colmap, named <sha256>-<file>. A portable build carries them in
 * engines/models so the first reconstruction needs no network at all. Copied
 * through a temporary name because COLMAP trusts whatever it finds there.
 */
function seedModelCache() {
  const bundled = join(enginesRoot, 'models');
  if (!existsSync(bundled)) return;
  const cache = join(homedir(), '.cache', 'colmap');
  try {
    mkdirSync(cache, { recursive: true });
    for (const name of readdirSync(bundled)) {
      // Other models live in the same folder; COLMAP's start with their hash.
      if (!/^[0-9a-f]{64}-/.test(name)) continue;
      const target = join(cache, name);
      if (existsSync(target)) continue;
      copyFileSync(join(bundled, name), `${target}.tmp`);
      renameSync(`${target}.tmp`, target);
    }
  } catch (error) {
    // Not fatal: COLMAP downloads whatever is missing.
    console.error(`could not seed the COLMAP model cache: ${error.message}`);
  }
}

async function startServer() {
  if (isPackaged) {
    const changed = changedFiles(appRoot, require('./integrity.json'));
    if (changed.length) throw new Error(`Some of Skyforge's files are damaged or were changed (${changed[0]}). Install Skyforge again; your models are kept.`);
  }
  serverPort = await freePort();
  mkdirSync(runtimeRoot, { recursive: true });
  mkdirSync(enginesRoot, { recursive: true });
  seedModelCache();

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
      ...bundledEngines,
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

/** The two pages this app shows: its local service, and the setup screen. */
function isOwnPage(url) {
  try {
    const { protocol, origin, pathname } = new URL(url);
    if (protocol === 'file:') return pathname.endsWith('/desktop/setup/setup.html');
    return origin === `http://127.0.0.1:${serverPort}`;
  } catch { return false; }
}

/** Like ipcMain.handle, but deaf to any page that is not ours. */
function handle(channel, action) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isOwnPage(event.senderFrame?.url || '')) throw new Error('Not allowed.');
    return action(event, ...args);
  });
}

function createWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1317' : '#e9edf1',
    show: false,
    title: 'Skyforge',
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !isPackaged,
    },
  });

  window.once('ready-to-show', () => window.show());
  window.setMenuBarVisibility(false);

  // Anything that is not this app opens in the real browser, never in here.
  // Web links only: openExternal would also run file: and other handlers.
  const openOutside = (url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); };
  window.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, url) => {
    if (isOwnPage(url)) return;
    event.preventDefault();
    openOutside(url);
  });

  return window;
}

// One instance only. A second one would start a second server and let two
// reconstructions fight over the same 8 GB of video memory.
if (!app.requestSingleInstanceLock()) app.exit(0);
app.on('second-instance', () => {
  if (!window || window.isDestroyed()) return;
  if (window.isMinimized()) window.restore();
  window.focus();
});

app.whenReady().then(async () => {
  // The default menu carries reload and developer-tool shortcuts.
  // A Mac has its menu at the top of the screen, and without it neither Cmd+C
  // nor Cmd+Q works.
  if (isMac) Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  else if (isPackaged) Menu.setApplicationMenu(null);
  // No camera, microphone, location or notifications: nothing here uses them.
  session.defaultSession.setPermissionRequestHandler((_contents, permission, decide) => decide(permission === 'fullscreen' || permission === 'pointerLock'));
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

handle('skyforge:paths', () => ({
  enginesRoot,
  runtimeRoot,
  port: serverPort,
  installed: enginesInstalled(),
  version: app.getVersion(),
  engines: engineManifest().engines.map(({ id, name, note }) => ({ id, name, note })),
}));

handle('skyforge:open-console', () => {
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
handle('skyforge:install', async (event) => {
  if (installing) return installing;
  const manifest = engineManifest();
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

handle('skyforge:reveal', (_event, target) => {
  const folder = target === 'engines' ? enginesRoot : runtimeRoot;
  shell.openPath(folder);
});

/** Every program below `pid`. A Mac, too, leaves them running when their parent goes. */
function killChildren(pid) {
  try {
    const pairs = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8', timeout: 10000 })
      .trim().split('\n').map((line) => line.trim().split(/\s+/).map(Number));
    const doomed = [pid];
    for (let i = 0; i < doomed.length; i += 1) doomed.push(...pairs.filter(([, parent]) => parent === doomed[i]).map(([child]) => child));
    for (const child of doomed.slice(1)) { try { process.kill(child, 'SIGKILL'); } catch { /* already gone */ } }
  } catch { /* the plain kill below still runs */ }
}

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
  if (pid && isMac) killChildren(pid);
  else if (pid) {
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
