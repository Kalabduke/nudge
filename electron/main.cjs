// Electron shell for the Linux AppImage. It serves the built web app from a
// private tasky:// origin, so localStorage is stable between launches and the
// app has no address bar, tabs or browser menus.

const { app, BrowserWindow, net, protocol, shell } = require('electron')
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

app.whenReady().then(() => {
  protocol.handle('tasky', (request) => {
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 })
    return handleAppRequest(request)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
