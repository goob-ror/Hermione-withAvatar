/**
 * Hermione desktop app. Two ways to run:
 *
 *  - Installed (self-contained): her server ships inside the app
 *    (resources/server, a Next standalone build) and runs with Electron's own
 *    Node. Data in %APPDATA%\Hermione\data (imported once from the project
 *    folder recorded at packaging), default workspace Documents\Hermione, voice
 *    environment in %LOCALAPPDATA%\Hermioneoice or the project's tools/voxcpm.
 *  - From the project (`pnpm desktop`): `next start` in the project folder, so
 *    .hermione/, tools/voxcpm and capabilities/ stay exactly where they are.
 *
 *  - Splash while the server starts; builds first if the build is missing or
 *    older than the source (so edits Hermione makes to herself show up).
 *  - One instance; a second launch focuses the window.
 *  - Closing the window hides to the tray, so the voice model stays loaded;
 *    Quit (tray) stops the server and everything it started.
 *  - Ctrl+Alt+H shows / hides her from anywhere.
 */
const { app, BrowserWindow, Menu, Tray, dialog, globalShortcut, nativeImage, session, shell } = require('electron')
const { spawn, spawnSync } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const net = require('net')
const path = require('path')

const PREFERRED_PORT = Number(process.env.HERMIONE_PORT) || 3210

// Draw the window on the integrated GPU (laptops with two GPUs) so the RTX's
// memory and time stay free for her voice model: with ~8 GB of VRAM, the voice
// slows down sharply once other apps fill it. HERMIONE_GPU=high reverses this.
if (process.env.HERMIONE_GPU !== 'high') app.commandLine.appendSwitch('force_low_power_gpu')
const HOTKEY = 'Control+Alt+H'
const TALK_HOTKEY = 'Control+Alt+Space'

/** Where Hermione lives: HERMIONE_HOME, else the folder recorded at packaging, else this repo. */
function hermioneHome() {
  if (process.env.HERMIONE_HOME) return path.resolve(process.env.HERMIONE_HOME)
  const recorded = path.join(process.resourcesPath || '', 'hermione-home.json')
  if (app.isPackaged && fs.existsSync(recorded)) {
    try {
      const { home } = JSON.parse(fs.readFileSync(recorded, 'utf8'))
      if (home && fs.existsSync(path.join(home, 'package.json'))) return home
    } catch {
      /* fall through */
    }
  }
  return path.resolve(__dirname, '..')
}

const HOME = hermioneHome()

/* Self-contained (installed) mode ------------------------------------- */
const RESOURCES = process.resourcesPath || ''
const BUNDLED_SERVER = path.join(RESOURCES, 'server', 'server.js')
const SELF_CONTAINED = app.isPackaged && fs.existsSync(BUNDLED_SERVER)
/** The project folder recorded at packaging, if it is still on this PC (data import, voice reuse). */
const PROJECT_HOME = fs.existsSync(path.join(HOME, 'package.json')) && fs.existsSync(path.join(HOME, '.hermione')) ? HOME : null
const DATA_DIR = path.join(app.getPath('userData'), 'data')
const WORKSPACE_DIR = path.join(app.getPath('documents'), 'Hermione')
const APP_DIR = path.join(RESOURCES, 'app')

/** Her voice environment: an explicit one, the installed one, else the project's (no second 10 GB download). */
function voiceHome() {
  if (process.env.HERMIONE_VOICE_HOME) return path.resolve(process.env.HERMIONE_VOICE_HOME)
  const installed = path.join(process.env.LOCALAPPDATA || app.getPath('userData'), 'Hermione', 'voice')
  const hasVenv = (dir) => fs.existsSync(path.join(dir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'))
  if (hasVenv(installed)) return installed
  if (PROJECT_HOME && hasVenv(path.join(PROJECT_HOME, 'tools', 'voxcpm'))) return path.join(PROJECT_HOME, 'tools', 'voxcpm')
  return installed
}

/** Runtime caches that are recreated on their own (and often locked): not imported. */
const SKIP_ON_IMPORT = new Set(['preview-profile', 'chrome-profile'])

/**
 * First launch of the installed app: bring over chats, providers, memories,
 * permissions and capabilities from the project folder. Never overwrites.
 */
async function importProjectData() {
  // providers.json is copied LAST, so an interrupted import simply resumes next launch.
  if (!PROJECT_HOME || fs.existsSync(path.join(DATA_DIR, 'providers.json'))) return
  const from = path.join(PROJECT_HOME, '.hermione')
  fs.mkdirSync(DATA_DIR, { recursive: true })
  const names = fs
    .readdirSync(from)
    .filter((n) => !SKIP_ON_IMPORT.has(n))
    .sort((a, b) => (a === 'providers.json') - (b === 'providers.json'))
  for (let i = 0; i < names.length; i++) {
    splashStatus(`Bringing over your chats and settings… (${i + 1}/${names.length})`)
    try {
      // Async: thousands of files must not freeze the app (Windows closes "not responding" apps).
      await fs.promises.cp(path.join(from, names[i]), path.join(DATA_DIR, names[i]), { recursive: true, errorOnExist: false, force: false })
    } catch (err) {
      log(`import: skipped ${names[i]}: ${err?.message || err}`)
    }
  }
  fs.writeFileSync(path.join(DATA_DIR, 'imported-from.txt'), `${from}\n${new Date().toISOString()}\n`)
  log(`imported data from ${from}`)
}
// Window / tray icon, shipped inside the app.
const ICON = path.join(__dirname, 'icon.png')
const LOG_DIR = path.join(app.getPath('userData'), 'logs')
const STATE_FILE = path.join(app.getPath('userData'), 'window.json')

let mainWindow = null
let splash = null
let tray = null
let server = null
let serverUrl = ''
/** Per-launch access token: only this app's window (cookie) can use the server. See proxy.ts. */
const ACCESS_TOKEN = crypto.randomBytes(32).toString('hex')
let quitting = false
let trayHintShown = false

/* ------------------------------------------------------------------ */
/* Logging                                                             */
/* ------------------------------------------------------------------ */

fs.mkdirSync(LOG_DIR, { recursive: true })
const logFile = fs.createWriteStream(path.join(LOG_DIR, 'server.log'), { flags: 'a' })
function log(line) {
  logFile.write(`[${new Date().toISOString()}] ${line}\n`)
}

/* ------------------------------------------------------------------ */
/* Splash                                                              */
/* ------------------------------------------------------------------ */

function showSplash() {
  splash = new BrowserWindow({
    width: 420,
    height: 260,
    frame: false,
    resizable: false,
    transparent: false,
    backgroundColor: '#0a0a0b',
    alwaysOnTop: true,
    skipTaskbar: false,
    icon: ICON,
    title: 'Hermione',
    webPreferences: { contextIsolation: true, sandbox: true },
  })
  splash.loadFile(path.join(__dirname, 'splash.html'))
  splash.on('closed', () => (splash = null))
}

function splashStatus(text) {
  log(`status: ${text}`)
  if (splash && !splash.isDestroyed()) {
    splash.webContents.executeJavaScript(`window.setStatus && window.setStatus(${JSON.stringify(text)})`).catch(() => {})
  }
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */

/** Run a Node script with Electron's bundled Node (no separate Node install needed). */
function nodeSpawn(args, opts = {}) {
  return spawn(process.execPath, args, {
    cwd: HOME,
    windowsHide: true,
    ...opts,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...(opts.env || {}) },
  })
}

const NEXT_BIN = () => path.join(HOME, 'node_modules', 'next', 'dist', 'bin', 'next')

/** Newest modification time under the folders a build depends on. */
function newestSource() {
  let newest = 0
  const roots = ['app', 'components', 'lib', 'public', 'proxy.ts', 'instrumentation.ts', 'next.config.mjs', 'package.json']
  const walk = (p) => {
    let st
    try {
      st = fs.statSync(p)
    } catch {
      return
    }
    if (st.isDirectory()) {
      const base = path.basename(p)
      if (base === 'node_modules' || base.startsWith('.') || base === 'live2d') return
      for (const name of fs.readdirSync(p)) walk(path.join(p, name))
    } else if (st.mtimeMs > newest) newest = st.mtimeMs
  }
  for (const r of roots) walk(path.join(HOME, r))
  return newest
}

function buildIsCurrent() {
  const id = path.join(HOME, '.next', 'BUILD_ID')
  try {
    return fs.statSync(id).mtimeMs >= newestSource()
  } catch {
    return false
  }
}

function runBuild() {
  return new Promise((resolve, reject) => {
    splashStatus('Preparing Hermione (one-time build, about a minute)…')
    const child = nodeSpawn([NEXT_BIN(), 'build'], { stdio: ['ignore', 'pipe', 'pipe'] })
    const onData = (b) => {
      const text = b.toString()
      log(`[build] ${text.trimEnd()}`)
      const step = text.match(/(Compiling|Compiled|Collecting|Generating|Finalizing|Creating)[^\n]*/)
      if (step) splashStatus(`Building: ${step[0].slice(0, 60)}`)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`build failed (exit ${code}) — see ${LOG_DIR}\\server.log`))))
  })
}

function portFree(port) {
  return new Promise((resolve) => {
    const s = net.createServer()
    s.once('error', () => resolve(false))
    s.once('listening', () => s.close(() => resolve(true)))
    s.listen(port, '127.0.0.1')
  })
}

async function pickPort() {
  for (let p = PREFERRED_PORT; p < PREFERRED_PORT + 20; p++) if (await portFree(p)) return p
  throw new Error(`no free port near ${PREFERRED_PORT}`)
}

async function waitForServer(url, child, timeoutMs = 120_000) {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error(`the server stopped (exit ${child.exitCode}) — see ${LOG_DIR}\\server.log`)
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
      if (res.status < 500) return
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error('the server did not start in time')
}

async function startServer() {
  if (SELF_CONTAINED) return startBundledServer()
  if (!fs.existsSync(NEXT_BIN())) {
    throw new Error(`Hermione's packages aren't installed in ${HOME}.\nRun "pnpm install" there once, then start Hermione again.`)
  }
  if (!buildIsCurrent()) await runBuild()

  splashStatus('Starting Hermione…')
  const port = await pickPort()
  serverUrl = `http://127.0.0.1:${port}`
  server = nodeSpawn([NEXT_BIN(), 'start', '-p', String(port), '-H', '127.0.0.1'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    // HERMIONE_DESKTOP_PID: the server exits by itself if this app dies (instrumentation.ts).
    env: {
      NODE_ENV: 'production',
      HERMIONE_DESKTOP: '1',
      HERMIONE_DESKTOP_PID: String(process.pid),
      HERMIONE_ACCESS_TOKEN: ACCESS_TOKEN,
    },
  })
  log(`server pid ${server.pid} on ${serverUrl} (home ${HOME})`)
  watchServer(server)
  await waitForServer(serverUrl, server)
}

/** Installed app: the server that ships inside it (Next standalone). */
async function startBundledServer() {
  await importProjectData()
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true })
  splashStatus('Starting Hermione…')
  const port = await pickPort()
  serverUrl = `http://127.0.0.1:${port}`
  const voice = voiceHome()
  server = nodeSpawn([BUNDLED_SERVER], {
    cwd: path.dirname(BUNDLED_SERVER),
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      NODE_ENV: 'production',
      PORT: String(port),
      HOSTNAME: '127.0.0.1',
      HERMIONE_DESKTOP: '1',
      HERMIONE_DESKTOP_PID: String(process.pid),
      HERMIONE_ACCESS_TOKEN: ACCESS_TOKEN,
      HERMIONE_CONFIG_DIR: DATA_DIR,
      AGENT_ROOT: WORKSPACE_DIR,
      HERMIONE_APP_DIR: APP_DIR,
      HERMIONE_VOICE_HOME: voice,
    },
  })
  log(`bundled server pid ${server.pid} on ${serverUrl} (data ${DATA_DIR}, workspace ${WORKSPACE_DIR}, voice ${voice})`)
  watchServer(server)
  await waitForServer(serverUrl, server)
}

/** Log a server's output and offer a restart if it stops unexpectedly. */
function watchServer(child) {
  child.stdout.on('data', (b) => log(b.toString().trimEnd()))
  child.stderr.on('data', (b) => log(b.toString().trimEnd()))
  child.on('exit', (code) => {
    log(`server exited (${code})`)
    if (!quitting && server === child) {
      server = null
      dialog
        .showMessageBox({
          type: 'error',
          title: 'Hermione stopped',
          message: 'Hermione’s server stopped unexpectedly.',
          detail: `See ${path.join(LOG_DIR, 'server.log')}`,
          buttons: ['Restart', 'Quit'],
        })
        .then(({ response }) => (response === 0 ? restartServer() : quit()))
    }
  })
}

/** Stop the server and everything it started (the voice service included). */
function stopServer() {
  const child = server
  server = null
  if (!child?.pid || child.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
  else child.kill('SIGTERM')
}

async function restartServer() {
  stopServer()
  try {
    if (mainWindow) mainWindow.loadFile(path.join(__dirname, 'splash.html'))
    await startServer()
    if (mainWindow) await loadApp()
  } catch (err) {
    fail(err)
  }
}

/* ------------------------------------------------------------------ */
/* Window                                                              */
/* ------------------------------------------------------------------ */

function loadBounds() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))
  } catch {
    return { width: 1440, height: 900 }
  }
}

function saveBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const state = { ...mainWindow.getNormalBounds(), maximized: mainWindow.isMaximized() }
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(state))
  } catch {
    /* not important */
  }
}

function isLocal(url) {
  try {
    const u = new URL(url)
    return u.hostname === '127.0.0.1' || u.hostname === 'localhost'
  } catch {
    return false
  }
}

function createWindow() {
  const bounds = loadBounds()
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 900,
    minHeight: 600,
    show: false,
    backgroundColor: '#0a0a0b',
    icon: ICON,
    title: 'Hermione',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      // Keep voice, timers and streaming running while she's minimised or hidden.
      backgroundThrottling: false,
      spellcheck: false,
    },
  })
  if (bounds.maximized) mainWindow.maximize()
  mainWindow.setMenuBarVisibility(false)

  // Links to the web open in your browser; Hermione's own pages stay in the app.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isLocal(url)) return { action: 'allow' }
    if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!isLocal(url) && !url.startsWith('file:')) {
      e.preventDefault()
      if (/^https?:\/\//i.test(url)) shell.openExternal(url)
    }
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
    splash?.close()
  })
  for (const ev of ['resize', 'move', 'maximize', 'unmaximize']) mainWindow.on(ev, saveBounds)

  // Close → tray: the server and the voice model stay warm. Quit from the tray.
  mainWindow.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    mainWindow.hide()
    if (!trayHintShown && tray) {
      trayHintShown = true
      tray.displayBalloon?.({
        title: 'Hermione is still here',
        content: 'She keeps running in the tray so her voice stays ready. Right-click the tray icon → Quit to stop her.',
        iconType: 'info',
      })
    }
  })
  mainWindow.on('hide', onWindowHidden)
  mainWindow.on('minimize', onWindowHidden)
  mainWindow.on('show', onWindowShown)
  mainWindow.on('restore', onWindowShown)
  mainWindow.on('closed', () => (mainWindow = null))
  loadApp().catch((err) => fail(err))
}

/** Give the window its access cookie (the port can change between launches), then load. */
async function loadApp() {
  await session.defaultSession.cookies.set({
    url: serverUrl,
    name: 'hermione_session',
    value: ACCESS_TOKEN,
    httpOnly: true,
    sameSite: 'strict',
  })
  await mainWindow.loadURL(serverUrl)
}

/** Ctrl+Alt+Space from anywhere: bring her up and start (or stop) listening. */
function pushToTalk() {
  if (!mainWindow) return
  showWindow()
  mainWindow.webContents.executeJavaScript("window.dispatchEvent(new Event('hermione-push-to-talk'))").catch(() => {})
}

/* ------------------------------------------------------------------ */
/* GPU: free the voice model when it isn't needed                      */
/* ------------------------------------------------------------------ */

/** Hidden in the tray this long → unload the voice (0 = never). */
const HIDDEN_UNLOAD_MS = (Number(process.env.HERMIONE_UNLOAD_HIDDEN_MIN ?? 15) || 0) * 60_000
/** A fullscreen app / game for this long → pause the voice. */
const GAME_AFTER_MS = 20_000

let hiddenTimer = null
let fullscreenSince = 0
let pausedForGame = false
let stateWatcher = null

async function voicePower(action, extra = {}) {
  if (!serverUrl) return
  try {
    await fetch(`${serverUrl}/api/voice/power`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-hermione-token': ACCESS_TOKEN },
      body: JSON.stringify({ action, ...extra }),
      signal: AbortSignal.timeout(5000),
    })
    log(`voice ${action}${extra.reason ? ` (${extra.reason})` : ''}`)
  } catch (err) {
    log(`voice ${action} failed: ${err?.message || err}`)
  }
}

function onWindowHidden() {
  clearTimeout(hiddenTimer)
  if (HIDDEN_UNLOAD_MS > 0) hiddenTimer = setTimeout(() => voicePower('unload'), HIDDEN_UNLOAD_MS)
}

function onWindowShown() {
  clearTimeout(hiddenTimer)
  hiddenTimer = null
  // Start loading while you look at her, so she can speak by the time you've typed.
  if (!pausedForGame) voicePower('wake')
}

/**
 * Windows' own "is a fullscreen app running" signal (SHQueryUserNotificationState):
 * 3 = exclusive Direct3D fullscreen (a game) → pause. 2 = busy / borderless
 * fullscreen: games often run like that, but so does a fullscreen video in a
 * browser — so 2 pauses only when the GPU is actually short of memory
 * (nvidia-smi). One small PowerShell loop reports "state freeMB" every 10 s
 * and exits by itself if the app is gone.
 */
function watchFullscreenApps() {
  if (process.platform !== 'win32' || process.env.HERMIONE_GAME_PAUSE === 'off') return
  const script = `
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -Namespace HermioneWin -Name Shell -MemberDefinition '[DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int state);'
while ($true) {
  if (-not (Get-Process -Id ${process.pid} -ErrorAction SilentlyContinue)) { exit }
  $s = 0; [void][HermioneWin.Shell]::SHQueryUserNotificationState([ref]$s)
  $free = -1
  if ($s -eq 2) { try { $free = [int]((& nvidia-smi --query-gpu=memory.free --format=csv,noheader,nounits 2>$null | Select-Object -First 1).Trim()) } catch { $free = -1 } }
  [Console]::Out.WriteLine("$s $free"); [Console]::Out.Flush()
  Start-Sleep -Seconds 10
}`
  stateWatcher = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'ignore'],
  })
  let buf = ''
  stateWatcher.stdout.on('data', (b) => {
    buf += b.toString()
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const [state, freeMb] = buf.slice(0, i).trim().split(/\s+/).map(Number)
      buf = buf.slice(i + 1)
      if (Number.isFinite(state)) onUserState(state, Number.isFinite(freeMb) ? freeMb : -1)
    }
  })
}

/** Below this much free VRAM, a borderless-fullscreen app counts as a game that needs the GPU. */
const GAME_FREE_VRAM_MB = 600

function onUserState(state, freeMb = -1) {
  // Her own window in fullscreen is not a game.
  const ours = mainWindow && !mainWindow.isDestroyed() && mainWindow.isFocused()
  const gpuShort = freeMb >= 0 && freeMb < GAME_FREE_VRAM_MB
  const fullscreen = !ours && (state === 3 || (state === 2 && gpuShort))
  if (fullscreen) {
    fullscreenSince ||= Date.now()
    if (!pausedForGame && Date.now() - fullscreenSince >= GAME_AFTER_MS) {
      pausedForGame = true
      voicePower('suspend', { reason: 'a game or fullscreen app is running' })
    }
  } else {
    fullscreenSince = 0
    if (pausedForGame) {
      pausedForGame = false
      voicePower('resume', { preload: !!mainWindow?.isVisible() })
    }
  }
}

function toggleWindow() {
  if (!mainWindow) return
  if (mainWindow.isVisible() && mainWindow.isFocused()) mainWindow.hide()
  else showWindow()
}

function showWindow() {
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createTray() {
  const image = nativeImage.createFromPath(ICON)
  tray = new Tray(image.isEmpty() ? nativeImage.createEmpty() : image.resize({ width: 16, height: 16, quality: 'best' }))
  tray.setToolTip('Hermione')
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Show Hermione', click: showWindow },
      { label: `Show / hide: ${HOTKEY.replace('Control', 'Ctrl')}`, enabled: false },
      { label: `Talk: ${TALK_HOTKEY.replace('Control', 'Ctrl')}`, enabled: false },
      { type: 'separator' },
      // The token rides once in the URL; the server swaps it for a cookie and drops it from the address.
      { label: 'Open in browser', click: () => serverUrl && shell.openExternal(`${serverUrl}/?hermione_token=${ACCESS_TOKEN}`) },
      { label: 'Open logs folder', click: () => shell.openPath(LOG_DIR) },
      { label: 'Restart Hermione', click: () => restartServer() },
      { type: 'separator' },
      { label: 'Quit', click: quit },
    ]),
  )
  tray.on('click', showWindow)
}

/**
 * Microphone (voice input), location, notifications and clipboard for Hermione's
 * own pages only. Hermione asks you first in her own consent cards.
 */
function setPermissions() {
  const allowed = new Set(['media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'])
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(isLocal(wc.getURL()) && allowed.has(permission))
  })
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                           */
/* ------------------------------------------------------------------ */

function fail(err) {
  log(`fatal: ${err?.stack || err}`)
  dialog.showErrorBox('Hermione could not start', String(err?.message || err))
  quit()
}

function quit() {
  quitting = true
  stopServer()
  app.quit()
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.setAppUserModelId('local.hermione.app')
  app.on('second-instance', showWindow)
  app.on('before-quit', () => {
    stateWatcher?.kill()
    quitting = true
    saveBounds()
    stopServer()
  })
  app.on('will-quit', () => globalShortcut.unregisterAll())
  // Stays alive in the tray when the window is closed.
  app.on('window-all-closed', () => {})

  app.whenReady().then(async () => {
    showSplash()
    setPermissions()
    try {
      await startServer()
    } catch (err) {
      return fail(err)
    }
    createTray()
    createWindow()
    watchFullscreenApps()
    if (!globalShortcut.register(HOTKEY, toggleWindow)) log(`could not register ${HOTKEY} (taken by another app)`)
    if (!globalShortcut.register(TALK_HOTKEY, pushToTalk)) log(`could not register ${TALK_HOTKEY} (taken by another app)`)
  })
}

// Last resort: never leave the server (and the GPU model) behind.
process.on('exit', stopServer)
