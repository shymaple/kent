/**
 * Kent as a desktop app, for people who will never type `npm start`.
 *
 * The app is a window and a tray icon around the same server `npm start` runs.
 * It does not reimplement anything: it starts server/index.js with Electron's
 * own Node (ELECTRON_RUN_AS_NODE), so the user needs no Node install, and points
 * it at the OS app-data folder, because the app bundle is read-only and is
 * replaced wholesale on every update.
 *
 * Three things a terminal used to hide had to be handled here:
 * - An app opened from Finder or the Start menu gets a bare PATH, so `claude`
 *   was "not installed" for everyone. We rebuild PATH and find it ourselves.
 * - Nobody sees the server's console, so it goes to a log file the tray opens.
 * - Closing the window must not stop syncing, so the app lives in the tray.
 */
import { app, BrowserWindow, Menu, Tray, dialog, nativeImage, shell } from 'electron';
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4317;
const ORIGIN = `http://localhost:${PORT}`;
const EXIT_PORT_IN_USE = 98; // server/index.js exits with this when the port is taken
const CLAUDE_CODE_URL = 'https://claude.com/claude-code';

let win = null;
let tray = null;
let server = null; // our child process, or null when attached to a running Kent
let quitting = false;
let log = null;
let logFile = '';

// ------------------------------------------------------------------ environment

/** The PATH a login shell would have: where Homebrew, npm and installers put things. */
function loginShellPath() {
  if (process.platform === 'win32') return '';
  try {
    // Markers, because an interactive shell's startup files may print banners.
    const r = spawnSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf "__KENT__%s__KENT__" "$PATH"'], {
      encoding: 'utf8',
      timeout: 5000,
    });
    return /__KENT__(.*)__KENT__/s.exec(r.stdout ?? '')?.[1] ?? '';
  } catch {
    return '';
  }
}

function buildPath() {
  const home = homedir();
  const usual =
    process.platform === 'win32'
      ? [join(home, '.local', 'bin'), process.env.APPDATA && join(process.env.APPDATA, 'npm')]
      : [
          join(home, '.local', 'bin'), // Claude Code's native installer
          join(home, '.claude', 'local'),
          '/opt/homebrew/bin',
          '/usr/local/bin',
          join(home, '.npm-global', 'bin'),
          join(home, '.volta', 'bin'),
          join(home, '.bun', 'bin'),
        ];
  const parts = [...loginShellPath().split(delimiter), ...(process.env.PATH ?? '').split(delimiter), ...usual];
  return [...new Set(parts.filter(Boolean))].join(delimiter);
}

/**
 * Absolute path to `claude`, or null. On Windows only claude.exe will do: an
 * npm-installed claude.cmd needs a shell to run, and Kent passes its prompt as
 * an argument, which must never go through a shell.
 */
function findClaude(pathValue) {
  const name = process.platform === 'win32' ? 'claude.exe' : 'claude';
  for (const dir of pathValue.split(delimiter)) {
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** process.env with PATH replaced. Windows spells it "Path"; two keys would be ambiguous. */
function envWith(pathValue, extra) {
  const env = { ...process.env };
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = pathValue;
  return { ...env, ...extra };
}

function openLog() {
  const dir = app.getPath('logs');
  mkdirSync(dir, { recursive: true });
  logFile = join(dir, 'kent.log');
  try {
    if (statSync(logFile).size > 5 * 1024 * 1024) renameSync(logFile, `${logFile}.1`);
  } catch {
    // no log yet
  }
  log = createWriteStream(logFile, { flags: 'a' });
  log.write(`\n--- Kent ${app.getVersion()} started ${new Date().toISOString()} ---\n`);
}

// ------------------------------------------------------------------ server

/** Is something answering on our port that is Kent? */
async function kentAlreadyRunning() {
  try {
    const res = await fetch(`${ORIGIN}/api/sync/status`);
    const body = await res.json();
    return res.ok && typeof body.running === 'boolean';
  } catch {
    return false;
  }
}

function startServer(env) {
  return new Promise((resolve, reject) => {
    // stdin stays open as a lifeline: server-entry.js exits when it closes.
    const child = spawn(process.execPath, [join(here, 'server-entry.js')], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let ready = false;
    let seen = '';
    child.stdout.on('data', (chunk) => {
      log.write(chunk);
      if (ready) return;
      seen = (seen + chunk).slice(-2000);
      if (seen.includes('Kent listening')) {
        ready = true;
        resolve(child);
      }
    });
    child.stderr.on('data', (chunk) => log.write(chunk));
    child.on('error', reject);
    child.on('exit', (code) => {
      log.write(`[desktop] server exited with code ${code}\n`);
      if (!ready) return reject(Object.assign(new Error(`server exited with code ${code}`), { exitCode: code }));
      server = null;
      if (!quitting) serverDied(code);
    });
  });
}

async function serverDied(code) {
  const { response } = await dialog.showMessageBox({
    type: 'error',
    message: 'Kent stopped unexpectedly',
    detail: `The background service exited (code ${code}). Your tasks are safe on disk.`,
    buttons: ['Restart Kent', 'Show log', 'Quit'],
    defaultId: 0,
  });
  if (response === 0) {
    app.relaunch();
  } else if (response === 1) {
    shell.showItemInFolder(logFile);
  }
  quitting = true;
  app.quit();
}

// ------------------------------------------------------------------ window and tray

/** Links leave the app for the default browser; only web, mail and Slack links. */
function openOutside(url) {
  try {
    if (['https:', 'http:', 'mailto:', 'slack:'].includes(new URL(url).protocol)) shell.openExternal(url);
  } catch {
    // not a URL
  }
}

function createWindow({ show }) {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'Kent',
    show: false,
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  if (show) win.once('ready-to-show', () => win.show());

  // The board is the only thing this window ever shows. Slack permalinks,
  // attachments and the Gmail consent page open in the user's own browser,
  // where they are already signed in.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== ORIGIN) {
      event.preventDefault();
      openOutside(url);
    }
  });

  // Closing hides: syncing carries on, and the tray brings it back.
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });

  win.loadURL(ORIGIN);
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  const mac = process.platform === 'darwin';
  const icon = nativeImage.createFromPath(join(here, 'assets', mac ? 'trayTemplate.png' : 'tray.png'));
  if (mac) icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip('Kent');

  const loginArgs = process.platform === 'win32' ? ['--hidden'] : [];
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open Kent', click: showWindow },
      { type: 'separator' },
      {
        label: 'Start Kent at login',
        type: 'checkbox',
        checked: app.getLoginItemSettings({ args: loginArgs }).openAtLogin,
        click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: loginArgs }),
      },
      { label: 'Show log file', click: () => shell.showItemInFolder(logFile) },
      { type: 'separator' },
      { label: 'Quit Kent', click: () => app.quit() },
    ])
  );
  // On macOS a click opens the menu; elsewhere a click should open the window.
  if (!mac) tray.on('click', showWindow);
}

async function explainMissingClaude() {
  const windowsNote =
    process.platform === 'win32'
      ? '\n\nOn Windows, use Claude Code\'s native installer: Kent looks for claude.exe.'
      : '';
  const { response } = await dialog.showMessageBox(win, {
    type: 'info',
    message: 'Kent needs Claude Code to sort your messages',
    detail:
      'Kent uses your own Claude Code login to decide which Slack messages are tasks for you - ' +
      'no API key, and a typical month is a few hundred short calls. ' +
      'Install Claude Code, run `claude` once in a terminal to sign in, then restart Kent.' +
      '\n\nUntil then Kent still collects your messages safely and sorts them once Claude is available.' +
      windowsNote,
    buttons: ['How to install Claude Code', 'Later'],
    defaultId: 0,
  });
  if (response === 0) shell.openExternal(CLAUDE_CODE_URL);
}

// ------------------------------------------------------------------ lifecycle

async function start() {
  openLog();
  const pathValue = buildPath();
  const claude = findClaude(pathValue);
  log.write(`[desktop] claude: ${claude ?? 'not found'}\n`);

  const env = envWith(pathValue, {
    ELECTRON_RUN_AS_NODE: '1',
    MYBOT_DATA_DIR: app.getPath('userData'),
    PORT: String(PORT),
    ...(claude ? { MYBOT_CLAUDE_BIN: claude } : {}),
  });

  try {
    server = await startServer(env);
  } catch (err) {
    if (err.exitCode === EXIT_PORT_IN_USE && (await kentAlreadyRunning())) {
      // `npm start` is already serving Kent: show that one rather than fight it.
      log.write('[desktop] attached to the Kent already running on this port\n');
    } else {
      await dialog.showMessageBox({
        type: 'error',
        message: 'Kent could not start',
        detail:
          err.exitCode === EXIT_PORT_IN_USE
            ? `Another program is using port ${PORT}. Close it and open Kent again.`
            : 'The background service did not start. The log file has the details.',
        buttons: ['Show log', 'Quit'],
      }).then(({ response }) => response === 0 && shell.showItemInFolder(logFile));
      quitting = true;
      app.quit();
      return;
    }
  }

  const launchedHidden =
    process.argv.includes('--hidden') || app.getLoginItemSettings().wasOpenedAtLogin === true;
  createWindow({ show: !launchedHidden });
  createTray();
  if (!claude) explainMissingClaude();
}

if (!app.requestSingleInstanceLock()) {
  // Kent is already open: the running copy shows its window instead.
  app.quit();
} else {
  app.on('second-instance', showWindow);
  app.on('activate', showWindow); // macOS: clicking the dock icon
  app.on('before-quit', () => {
    quitting = true;
    server?.kill();
  });
  app.on('window-all-closed', () => {
    // Windows hide rather than close, so this only fires on quit.
  });
  app.whenReady().then(start);
}
