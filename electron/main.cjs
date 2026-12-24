// Electron shell for the desktop builds. It serves the built web app from a
// private tasky:// origin, so localStorage is stable between launches and the
// app has no address bar, tabs or browser menus. Made by Kaleab Abduke.

const { app, BrowserWindow, dialog, ipcMain, Menu, net, protocol, shell, Notification, Tray, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ROOT = path.join(__dirname, '..', 'dist', 'client')

// The app stays in the tray after the window closes, so reminder timers keep
// running and show a notification at the right minute.
let tray = null
let quitting = false
let appWindow = null
const reminderTimers = new Map()

function windowOrNull() {
  const win = appWindow && !appWindow.isDestroyed() ? appWindow : BrowserWindow.getAllWindows()[0]
  return win && !win.isDestroyed() ? win : null
}

function showWindow() {
  const win = windowOrNull()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function reminderNotification(payload) {
  try {
    const title = typeof payload?.title === 'string' ? payload.title.slice(0, 120) : 'Nudge'
    const body = typeof payload?.body === 'string' ? payload.body.slice(0, 200) : 'A task is due.'
    const taskId = typeof payload?.taskId === 'string' ? payload.taskId : ''
    const note = new Notification({ title, body, icon: path.join(ROOT, 'icons', 'icon-192.png') })
    note.on('click', () => {
      showWindow()
      const win = windowOrNull()
      if (win && taskId) win.webContents.send('nudge:reminder-action', { taskId, action: 'open' })
    })
    note.show()
  } catch {
    /* notifications may be off: the in-app reminder still works */
  }
}

function createTray() {
  if (tray) return
  try {
    const icon = nativeImage.createFromPath(path.join(ROOT, 'icons', 'icon-192.png')).resize({ width: 22, height: 22 })
    tray = new Tray(icon)
    tray.setToolTip('Nudge')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Nudge', click: showWindow },
        { type: 'separator' },
        {
          label: 'Quit Nudge',
          click: () => {
            quitting = true
            app.quit()
          },
        },
      ]),
    )
    tray.on('click', showWindow)
  } catch {
    tray = null
  }
}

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
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })

  // Links to the outside world open in the normal browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  win.loadURL('tasky://app/')

  // Closing the window keeps Nudge in the tray. Reminders still arrive, and
  // the tray menu has Open and Quit.
  win.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    win.hide()
  })

  appWindow = win
  return win
}

// --- Auto update (Windows installer + Linux AppImage). On start, every
// 4 hours, and when the window regains focus (throttled, which also catches
// coming back online). Offline checks simply fail quietly and the app runs as-is.
const UPDATE_REPO = { owner: 'Kalabduke', repo: 'nudge-tasks' }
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
  const sendStatus = (status, detail) => {
    try {
      const target = win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0]
      if (target && !target.isDestroyed()) target.webContents.send('nudge:update-status', { status, detail })
    } catch {}
  }
  ipcMain.handle('nudge:version', () => app.getVersion())

  let autoUpdater
  try {
    autoUpdater = require('electron-updater').autoUpdater
  } catch {
    ipcMain.handle('nudge:check-updates', () => ({ status: 'unavailable' }))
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
    ipcMain.handle('nudge:check-updates', () => ({ status: 'unavailable' }))
    return
  }

  let lastCheckAt = Date.now()
  let promptedVersion = null
  let promptOpen = false

  const check = async (force = false) => {
    // Packaged builds only (not `electron .` in development).
    if (!app.isPackaged) {
      sendStatus('dev')
      return { status: 'dev' }
    }
    const now = Date.now()
    if (!force && now - lastCheckAt < FOCUS_COOLDOWN_MS) return { status: 'throttled' }
    lastCheckAt = now
    sendStatus('checking')
    try {
      const res = await autoUpdater.checkForUpdates()
      const next = res?.updateInfo?.version
      if (!next || next === app.getVersion()) {
        sendStatus('up-to-date', app.getVersion())
        return { status: 'up-to-date', version: app.getVersion() }
      }
      return { status: 'available', version: next }
    } catch (err) {
      sendStatus('error', err?.message || 'Could not check for updates.')
      return { status: 'error' }
    }
  }

  ipcMain.handle('nudge:check-updates', () => check(true))

  autoUpdater.on('update-available', (info) => {
    sendStatus('downloading', info.version)
    try {
      const n = new Notification({
        title: 'Nudge update ready',
        body: `Version ${info.version} is downloading in the background. It installs when you quit Nudge.`,
      })
      n.show()
    } catch {}
  })

  autoUpdater.on('update-not-available', () => {
    sendStatus('up-to-date', app.getVersion())
  })

  autoUpdater.on('update-downloaded', (info) => {
    sendStatus('ready', info.version)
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
    sendStatus('error', err?.message || 'Update error')
  })

  app.on('browser-window-focus', () => void check(false))
  // First check shortly after start (when the window is up), then every 4h,
  // and again on focus (throttled to 15m, covers returning online).
  setTimeout(() => void check(true), 8000)
  setInterval(() => void check(true), CHECK_INTERVAL_MS)
}

app.whenReady().then(() => {
  app.setAboutPanelOptions?.({
    applicationName: 'Nudge',
    applicationVersion: app.getVersion(),
    credits: 'Made by Kaleab Abduke',
  })
  protocol.handle('tasky', (request) => {
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
    return handleAppRequest(request)
  })

  createWindow()
  createTray()
  // Start with the computer so closed-window reminders still arrive. The
  // window opens hidden at login and reminders come through the tray process.
  try {
    app.setLoginItemSettings({ openAtLogin: true, openAsHidden: true, args: ['--hidden'] })
  } catch {}
  if (process.argv.includes('--hidden')) setTimeout(() => windowOrNull()?.hide(), 1200)

  ipcMain.handle('nudge:notify', (_event, payload) => {
    // Actions are only sent back to an open window; the notification still shows.
    const taskId = typeof payload?.taskId === 'string' ? payload.taskId : ''
    const opts = { title: payload?.title, body: payload?.body, taskId }
    if (process.platform === 'darwin' && taskId) {
      try {
        const note = new Notification({ title: String(payload?.title || 'Nudge'), body: String(payload?.body || 'A task is due.') })
        note.show()
      } catch {}
      return
    }
    reminderNotification(opts)
  })

  ipcMain.on('nudge:schedule-reminders', (_event, items) => {
    for (const timer of reminderTimers.values()) clearTimeout(timer)
    reminderTimers.clear()
    if (!Array.isArray(items)) return
    for (const item of items.slice(0, 100)) {
      const at = Number(item?.at)
      if (!Number.isFinite(at) || at <= Date.now()) continue
      // setTimeout cap is about 24.8 days; reminders further out are re-sent
      // whenever the app opens or tasks change.
      const delay = Math.min(at - Date.now(), 2_000_000_000)
      const timer = setTimeout(() => {
        reminderNotification({ title: item.title, body: item.body, taskId: item.taskId })
      }, delay)
      reminderTimers.set(String(item.id ?? at), timer)
    }
  })

  ipcMain.handle('nudge:open-at-login', (_event, enabled) => {
    try {
      app.setLoginItemSettings({ openAtLogin: Boolean(enabled), openAsHidden: true, args: ['--hidden'] })
      return { ok: true }
    } catch {
      return { ok: false }
    }
  })

  setupAutoUpdate(appWindow)

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  quitting = true
  for (const timer of reminderTimers.values()) clearTimeout(timer)
  reminderTimers.clear()
})

// Keep the process alive in the tray on Windows and Linux too. Quit comes from
// the tray menu or the app menu, so reminders are not lost on window close.
app.on('window-all-closed', () => {
  /* stay in the tray */
})
