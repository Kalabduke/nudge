// Publish a Nudge desktop release and point the update feed at it.
//
//   node scripts/publish-update.mjs [--dry-run] [--notes "text"]
//
// 1. Builds the web app + AppImage + Windows installer (electron-builder).
// 2. Uploads the installer files to a GitHub Release (Kalabduke/nudge).
// 3. Re-uploads latest.yml / latest-linux.yml to the release tagged
//    "latest", so /api/update/* redirects always find the current feed.
//
// Run it after every version bump: change "version" in package.json, then
// `npm run release`. The Worker feed is a redirect, so no redeploy is
// needed when a version goes out.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const dry = process.argv.includes('--dry-run')
const notesIdx = process.argv.indexOf('--notes')
const notes = notesIdx >= 0 ? process.argv[notesIdx + 1] : 'Nudge update.'
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const version = pkg.version
const tag = `v${version}`
const rel = 'release'
const linuxFile = `Nudge-${version}-x86_64.AppImage`
const winFile = `Nudge-Setup-${version}.exe`

function run(cmd, args, opts = {}) {
  console.log(`$ ${cmd} ${args.join(' ')}`)
  if (opts.dry) return
  execFileSync(cmd, args, { stdio: 'inherit', ...opts })
}
function exists(p) { return fs.existsSync(path.join(rel, p)) }

if (!dry) {
  run('npm', ['run', 'build'])
  run('npx', ['electron-builder', '--linux', 'AppImage', '--win', 'nsis'])
}
for (const f of [linuxFile, winFile, 'latest.yml', 'latest-linux.yml', `${winFile}.blockmap`]) {
  if (!exists(f)) { console.error(`Missing release/${f}`); process.exit(1) }
}
const linuxYml = fs.readFileSync(path.join(rel, 'latest-linux.yml'), 'utf8')
const winYml = fs.readFileSync(path.join(rel, 'latest.yml'), 'utf8')
if (!linuxYml.includes(`version: ${version}`) || !winYml.includes(`version: ${version}`)) {
  console.error('latest*.yml version does not match package.json'); process.exit(1)
}
if (dry) {
  console.log(`dry-run ok: would publish ${tag} with ${linuxFile}, ${winFile}, latest.yml, latest-linux.yml`)
  process.exit(0)
}
function gh(args) {
  console.log(`$ gh ${args.join(' ')}`)
  execFileSync('gh', args, { stdio: 'inherit' })
}
// Version release (create if missing, else upload assets into it).
try {
  gh(['release', 'view', tag, '-R', 'Kalabduke/nudge'])
} catch {
  gh(['release', 'create', tag, '-R', 'Kalabduke/nudge', '--title', `Nudge ${version}`, '--notes', notes])
}
gh(['release', 'upload', tag, path.join(rel, linuxFile), path.join(rel, winFile), path.join(rel, `${winFile}.blockmap`), '-R', 'Kalabduke/nudge', '--clobber'])
// Feed redirect target: keep "latest" tag pointing at the current yml files.
// GitHub serves /releases/download/latest/<file> from the release whose tag
// is literally "latest", so create/update that release with only the ymls.
try {
  gh(['release', 'view', 'latest', '-R', 'Kalabduke/nudge'])
} catch {
  gh(['release', 'create', 'latest', '-R', 'Kalabduke/nudge', '--title', 'Update feed', '--notes', 'Update feed files. Do not download directly.'])
}
gh(['release', 'upload', 'latest', path.join(rel, 'latest.yml'), path.join(rel, 'latest-linux.yml'), '-R', 'Kalabduke/nudge', '--clobber'])
console.log(`Published ${tag}. Feed: https://tasky-ovgbgk.freebuff.site/api/update/latest.yml`)
