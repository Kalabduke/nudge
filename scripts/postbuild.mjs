// Strips files the Sites uploader refuses (hidden files and source maps)
// from the build output, and injects the complete client asset list into
// dist/client/sw.js so offline PWAs work without visiting lazy routes first.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'

function clean(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name.startsWith('.') && name !== '.assetsignore') {
      rmSync(path, { recursive: true, force: true })
      continue
    }
    if (name.endsWith('.map')) {
      rmSync(path, { recursive: true, force: true })
      continue
    }
    if (statSync(path).isDirectory()) clean(path)
  }
}

function collectPrecache(root, dir = root, out = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      collectPrecache(root, full, out)
      continue
    }
    const rel = `/${relative(root, full).replace(/\\/g, '/')}`
    if (rel === '/index.html' || rel === '/sw.js' || rel === '/version.json' || rel === '/.assetsignore' || rel === '/browserconfig.xml') {
      continue
    }
    out.push(rel)
  }
  return out
}

const distDir = new URL('../dist', import.meta.url).pathname
clean(distDir)

const clientDir = join(distDir, 'client')
const swPath = join(clientDir, 'sw.js')
if (existsSync(swPath)) {
  const assets = ['/', ...collectPrecache(clientDir).sort()]
  const hash = createHash('sha1').update(assets.join('\n')).digest('hex').slice(0, 10)
  const cacheName = `nudge-shell-${hash}`
  const swSource = readFileSync(swPath, 'utf8')
  const updated = swSource
    .replace(/const CACHE = '[^']+'/, `const CACHE = '${cacheName}'`)
    .replace(/const SHELL = \[[\s\S]*?\]/, `const SHELL = ${JSON.stringify(assets, null, 2)}`)
  writeFileSync(swPath, updated)
}
