// Publish a Nudge desktop release and update both GitHub release metadata
// and the "latest" feed release automatically.
//
//   node scripts/publish-update.mjs [--dry-run] [--notes "text"]
//
// 1. Builds the web app + AppImage + Windows NSIS installer (electron-builder).
// 2. Uploads installers AND latest.yml / latest-linux.yml to the versioned
//    GitHub Release (Kalabduke/nudge-tasks, tag v<version>, marked Latest) so
//    electron-updater's GitHubProvider always finds latest*.yml.
// 3. Re-uploads latest.yml / latest-linux.yml to the "latest" tag release
//    (kept non-Latest) so /api/update/* redirects also stay current.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const REPO = 'Kalabduke/nudge-tasks'
const dry = process.argv.includes('--dry-run')
const notesIdx = process.argv.indexOf('--notes')
const notes = notesIdx >= 0 ? process.argv[notesIdx + 1] : 'Nudge update.'
const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const version = pkg.version
const tag = `v${version}`
const rel = 'release'
const linuxFile = `Nudge-${version}-x86_64.AppImage`
const winFile = `Nudge-Setup-${version}.exe`
const winBlockmap = `${winFile}.blockmap`
const apkFile = `Nudge-${version}-android.apk`

function run(cmd, args, opts = {}) {
  console.log(`$ ${cmd} ${args.join(' ')}`)
  if (opts.dry) return
  execFileSync(cmd, args, { stdio: 'inherit', ...opts })
}
function exists(p) {
  return fs.existsSync(path.join(rel, p))
}

if (!dry) {
  run('npm', ['run', 'build'])
  run('npx', ['electron-builder', '--linux', 'AppImage', '--win', 'nsis', '--publish', 'never'])
}

for (const f of [linuxFile, winFile, winBlockmap, 'latest.yml', 'latest-linux.yml']) {
  if (!exists(f)) {
    console.error(`Missing release/${f}`)
    process.exit(1)
  }
}

const linuxYml = fs.readFileSync(path.join(rel, 'latest-linux.yml'), 'utf8')
const winYml = fs.readFileSync(path.join(rel, 'latest.yml'), 'utf8')
if (!linuxYml.includes(`version: ${version}`) || !winYml.includes(`version: ${version}`)) {
  console.error('latest*.yml version does not match package.json')
  process.exit(1)
}

if (dry) {
  console.log(
    `dry-run ok: would publish ${tag} (--latest) with ${linuxFile}, ${winFile}, ${winBlockmap}, latest.yml, latest-linux.yml and update feed tag "latest" (--latest=false)`,
  )
  process.exit(0)
}

function gh(args, capture = false) {
  console.log(`$ gh ${args.join(' ')}`)
  return execFileSync('gh', args, { stdio: capture ? 'pipe' : 'inherit', encoding: 'utf8' })
}

function ensureRelease(releaseTag, title, releaseNotes, isLatest) {
  try {
    gh(['release', 'view', releaseTag, '-R', REPO], true)
  } catch {
    gh([
      'release',
      'create',
      releaseTag,
      '-R',
      REPO,
      '--title',
      title,
      '--notes',
      releaseNotes,
      isLatest ? '--latest' : '--latest=false',
    ])
  }
}

// 1. Versioned release: upload binaries, blockmap, AND latest*.yml (required by GitHubProvider).
ensureRelease(tag, `Nudge ${version}`, notes, true)
const uploadFiles = [
  path.join(rel, linuxFile),
  path.join(rel, winFile),
  path.join(rel, winBlockmap),
  path.join(rel, 'latest.yml'),
  path.join(rel, 'latest-linux.yml'),
]
if (exists(apkFile)) uploadFiles.push(path.join(rel, apkFile))
gh(['release', 'upload', tag, ...uploadFiles, '-R', REPO, '--clobber'])
gh(['release', 'edit', tag, '-R', REPO, '--latest'])

// 2. Feed redirect target: keep the "latest" tag pointing at the current ymls without stealing GitHub's Latest badge.
ensureRelease('latest', 'Update feed', 'Update feed files. Do not download directly.', false)
gh(['release', 'upload', 'latest', path.join(rel, 'latest.yml'), path.join(rel, 'latest-linux.yml'), '-R', REPO, '--clobber'])
gh(['release', 'edit', 'latest', '-R', REPO, '--latest=false'])

// 3. Verify both the GitHub Latest release and the Worker feed resolve to this version.
const checkUrls = [
  `https://github.com/${REPO}/releases/download/${tag}/latest.yml`,
  `https://github.com/${REPO}/releases/download/${tag}/latest-linux.yml`,
  `https://github.com/${REPO}/releases/download/latest/latest.yml`,
  `https://github.com/${REPO}/releases/download/latest/latest-linux.yml`,
]
for (const url of checkUrls) {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) {
    console.error(`Feed verification failed (${res.status}): ${url}`)
    process.exit(1)
  }
  const body = await res.text()
  if (!body.includes(`version: ${version}`)) {
    console.error(`Feed verification mismatch for ${url}: expected version: ${version}`)
    process.exit(1)
  }
}

console.log(`Published ${tag} and verified feed. Worker feed: https://tasky-ovgbgk.freebuff.site/api/update/latest.yml`)
