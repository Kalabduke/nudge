// Electron shell for the desktop builds. It serves the built web app from a
// private tasky:// origin, so localStorage is stable between launches and the
// app has no address bar, tabs or browser menus. Made by Kaleab Abduke.

const { app, BrowserWindow, dialog, net, protocol, shell, Notification } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..', 'dist', 'client')

// Keep local tasks and the saved background when the name changes: copy the
// first old profile folder once, then always use "Nudge".
const profileRoot = app.getPath('appData')
const profile = path.join(profileRoot, 'Nudge')
if (!fs.existsSync(profile)) {
  for (const name of ['Desta', 'Tasky', 'tasks']) {
    const old = path.join(profileRoot, name)
    if (!fs.existsSync(old)) continue
    try {
      fs.cpSync(old, profile, { recursive: true })
    } catch {
      /* start fresh if the old profile cannot be copied */
    }
    break
  }
}
app.setPath('userData', profile)

const MIME = {
  '.css': 'text/css',
  '.html': 'text/html',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml',
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'tasky', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])

/** The file for a URL path, falling back to index.html (the app is a SPA). */
function fileFor(pathname) {
  const index = path.join(ROOT, 'index.html')
  let relative = pathname.replace(/^\/+/, '')
  try {
    relative = decodeURIComponent(relative)
  } catch {
    return index
  }
  const file = path.resolve(ROOT, relative || 'index.html')
  if (!file.startsWith(ROOT + path.sep) && file !== index) return index
  return fs.existsSync(file) && fs.statSync(file).isFile() ? file : index
}

async function handleAppRequest(request) {
  const url = new URL(request.url)
  const file = fileFor(url.pathname)
  const body = await fs.promises.readFile(file)
  return new Response(body, {
    headers: { 'content-type': MIME[path.extname(file)] ?? 'application/octet-stream' },
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 720,
    minHeight: 520,
    title: 'Nudge',
    backgroundColor: '#9ec3d4',
    autoHideMenuBar: true,
    // Keep the reminder timer at full speed while the window is behind another
    // window or minimised. Chromium otherwise slows timers in a hidden window
    // by about a second, so a reminder would show late.
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
  })

  // Links to the outside world open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  win.loadURL('tasky://app/')
}

// --- Auto update (Windows installer + Linux AppImage). On start, every
// 4 hours, and when the window regains focus (throttled, which also catches
// coming back online). Offline checks simply fail quietly and the app runs as-is.
const UPDATE_REPO = { owner: 'Kalabduke', repo: 'nudge' }
const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
const FOCUS_COOLDOWN_MS = 15 * 60 * 1000

function createUpdaterLogger() {
  const logFile = path.join(app.getPath('userData'), 'updater.log')
  const write = (level, msg) => {
    const line = `${new Date().toISOString()} [${level}] ${String(msg)}\n`
    if (level === 'error' || level === 'warn') console[level]('[updater]', msg)
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true })
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 256 * 1024) {
        fs.writeFileSync(logFile, '')
      }
      fs.appendFileSync(logFile, line)
    } catch {}
  }
  return {
    info: (msg) => write('info', msg),
    warn: (msg) => write('warn', msg),
    error: (msg) => write('error', msg),
  }
}

function setupAutoUpdate(win) {
  let autoUpdater
  try {
    autoUpdater = require('electron-updater').autoUpdater
  } catch {
    return
  }
  try {
    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false
    autoUpdater.allowDowngrade = false
    autoUpdater.logger = createUpdaterLogger()
    // Set the provider once at startup before any check runs (re-calling
    // setFeedURL during an active check can leave clientPromise/provider undefined).
    autoUpdater.setFeedURL({ provider: 'github', ...UPDATE_REPO })
  } catch {
    return
  }

  let lastCheckAt = Date.now()
  let promptedVersion = null
  let promptOpen = false

  const check = (force = false) => {
    // Packaged builds only (not `electron .` in development).
    if (!app.isPackaged) return
    const now = Date.now()
    if (!force && now - lastCheckAt < FOCUS_COOLDOWN_MS) return
    lastCheckAt = now
    autoUpdater.checkForUpdates().catch(() => {})
  }

  autoUpdater.on('update-available', (info) => {
    try {
      const n = new Notification({
        title: 'Nudge update ready',
        body: `Version ${info.version} is downloading in the background. It installs when you quit Nudge.`,
      })
      n.show()
    } catch {}
  })

  autoUpdater.on('update-downloaded', (info) => {
    try {
      if (info.version === app.getVersion()) return
      if (promptOpen || promptedVersion === info.version) return
      const winLive = win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0]
      if (!winLive || winLive.isDestroyed()) return
      promptOpen = true
      promptedVersion = info.version
      dialog
        .showMessageBox(winLive, {
          type: 'question',
          buttons: ['Restart now', 'Later'],
          defaultId: 0,
          cancelId: 1,
          title: 'Nudge update ready',
          message: `Nudge ${info.version} is ready.`,
          detail: 'Restart now to finish the update, or keep working and it installs next time you quit.',
        })
        .then(({ response }) => {
          promptOpen = false
          if (response === 0) autoUpdater.quitAndInstall()
        })
        .catch(() => {
          promptOpen = false
        })
    } catch {
      promptOpen = false
    }
  })

  autoUpdater.on('error', (err) => {
    autoUpdater.logger?.warn?.(err?.message || String(err))
  })

  app.on('browser-window-focus', () => check(false))
  // First check shortly after start (when the window is up), then every 4h,
  // and again on focus (throttled to 15m, covers returning online).
  setTimeout(() => check(true), 8000)
  setInterval(() => check(true), CHECK_INTERVAL_MS)
}

app.whenReady().then(() => {
  protocol.handle('tasky', (request) => {
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
    return handleAppRequest(request)
  })

  createWindow()
  const win = BrowserWindow.getAllWindows()[0]
  setupAutoUpdate(win)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
