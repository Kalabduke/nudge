// Electron shell for the Linux AppImage. It serves the built web app from a
// private tasky:// origin, so localStorage is stable between launches and the
// app has no address bar, tabs or browser menus.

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
// 4 hours, and when the app comes back into view / the window regains focus
// (which also catches the moment the machine comes back online and the app
// is refocused). Offline the check simply fails and the app runs as it is.
const UPDATE_URL = 'https://tasky-ovgbgk.freebuff.site/api/update'
const UPDATE_REPO = { owner: 'Kalabduke', repo: 'nudge' }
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
    autoUpdater.logger = null
    // Tell the updater where to look BEFORE the first check. The generic /
    // Worker feed is set here once, at start. (Calling setFeedURL inside
    // every check used to replace the provider while a check was already
    // running and throw "Cannot read properties of undefined", which
    // killed the check before it ever reached the network.)
    autoUpdater.setFeedURL({ provider: 'github', ...UPDATE_REPO })
  } catch {
    return
  }
  const check = () => {
    // Packaged builds only (not `electron .` in development).
    if (!app.isPackaged) return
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
      const winLive = win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0]
      const choice = winLive && !winLive.isDestroyed()
        ? dialog.showMessageBoxSync(winLive, {
            type: 'question',
            buttons: ['Restart now', 'Later'],
            defaultId: 0,
            cancelId: 1,
            title: 'Nudge update ready',
            message: `Nudge ${info.version} is ready.`,
            detail: 'Restart now to finish the update, or keep working and it installs next time you quit.',
          })
        : 1
      if (choice === 0) autoUpdater.quitAndInstall()
    } catch {}
  })
  autoUpdater.on('error', () => {})
  const onFocus = () => check()
  win?.on('focus', onFocus)
  app.on('browser-window-focus', onFocus)
  // First check shortly after start (when the window is up), then every 4h,
  // and again on focus (covers returning online).
  setTimeout(check, 8000)
  setInterval(check, 4 * 60 * 60 * 1000)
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
