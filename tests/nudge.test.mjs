import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { rolldown } from 'rolldown'

const ROOT = path.resolve(import.meta.dirname, '..')
const TEST_CACHE = path.join(ROOT, 'node_modules', '.cache', 'nudge-test')
test.after(() => fs.rmSync(TEST_CACHE, { recursive: true, force: true }))

async function loadTsModule(relPath) {
  fs.mkdirSync(TEST_CACHE, { recursive: true })
  const outDir = fs.mkdtempSync(path.join(TEST_CACHE, 'run-'))
  const bundle = await rolldown({
    input: path.join(ROOT, relPath),
    external: ['react', 'react-dom', 'lucide-react', 'motion/react', '@capacitor/filesystem', '@capacitor/share', 'kenat'],
  })
  await bundle.write({ dir: outDir, entryFileNames: 'mod.mjs', format: 'esm' })
  await bundle.close()
  return import(pathToFileURL(path.join(outDir, 'mod.mjs')).href)
}

function makeD1Mock() {
  const sqlite = new DatabaseSync(':memory:')
  return {
    sqlite,
    db: {
      prepare(sql) {
        const stmt = sqlite.prepare(sql)
        let params = []
        return {
          bind(...args) {
            params = args
            return this
          },
          async run() {
            const r = stmt.run(...params)
            return { success: true, meta: { changes: Number(r.changes) } }
          },
          async first() {
            const r = stmt.get(...params)
            return r === undefined ? null : r
          },
          async all() {
            return { results: stmt.all(...params) }
          },
        }
      },
    },
  }
}

test('parseQuickAdd extracts tags, priority, dates, and reminder times', async () => {
  const { parseQuickAdd } = await loadTsModule('src/lib/quickAdd.ts')
  const now = new Date(2026, 11, 14, 8, 0, 0) // Mon Dec 14 2026 08:00

  const a = parseQuickAdd('Buy milk tomorrow @9am #errands !high', now)
  assert.equal(a.title, 'Buy milk')
  assert.deepEqual(a.tags, ['errands'])
  assert.equal(a.priority, 3)
  assert.equal(a.due, '2026-12-15')
  assert.equal(a.remindAt, new Date(2026, 11, 15, 9, 0, 0).getTime())

  const b = parseQuickAdd('Pay 2 bills friday @14:30 !!!', now)
  assert.equal(b.title, 'Pay 2 bills')
  assert.equal(b.priority, 3)
  assert.equal(b.due, '2026-12-18')
  assert.equal(b.remindAt, new Date(2026, 11, 18, 14, 30, 0).getTime())

  const c = parseQuickAdd('Plan sprint next week #work !med', now)
  assert.equal(c.title, 'Plan sprint')
  assert.equal(c.due, '2026-12-21')
  assert.equal(c.priority, 2)
  assert.equal(c.remindAt, null)
})

test('background and import validation reject SVG data URLs', async () => {
  const { isSafeImageDataUrl } = await loadTsModule('src/lib/background.ts')
  const { parseImport } = await loadTsModule('src/lib/io.ts')

  assert.equal(isSafeImageDataUrl('data:image/png;base64,AAAA'), true)
  assert.equal(isSafeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'), true)
  assert.equal(isSafeImageDataUrl('data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), false)
  assert.equal(isSafeImageDataUrl('data:image/svg+xml,<svg/>'), false)

  const imported = parseImport(
    JSON.stringify({
      tasks: [{ id: '1', title: 'Task 1' }],
      lists: [],
      backgroundImage: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    }),
  )
  assert.equal(imported.photo, null)
  assert.equal(imported.state.tasks.length, 1)
})

test('store normalizeState and nextDue validate and advance repeating tasks', async () => {
  const { normalizeState, nextDue } = await loadTsModule('src/app/store.ts')
  const state = normalizeState({
    tasks: [
      { id: 't1', title: 'Valid task', listId: 'missing', priority: 99, tags: ['missing-tag'] },
      { id: 't2', title: '   ' },
    ],
    lists: [{ id: 'l1', name: 'Work', tone: 'blue', icon: 'briefcase' }],
    tags: [{ id: 'tag1', name: 'urgent', tone: 'rose' }],
  })
  assert.equal(state.tasks.length, 1)
  assert.equal(state.tasks[0].listId, null)
  assert.equal(state.tasks[0].priority, 0)
  assert.deepEqual(state.tasks[0].tags, [])

  const future = nextDue({
    id: 'r1',
    title: 'Daily',
    notes: '',
    done: false,
    starred: false,
    due: '2099-01-01',
    listId: null,
    priority: 0,
    tags: [],
    subtasks: [],
    repeat: { unit: 'month', every: 1 },
    remindAt: null,
    order: 1,
    nextId: null,
    createdAt: 1,
    completedAt: null,
  })
  assert.equal(future, '2099-02-01')
})

test('worker security: CORS, push SSRF/deviceSecret, Telegram & Google relays, sessions, shares', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()

  const BOT_TOKEN = '123456:TEST_BOT_TOKEN'
  const GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com'
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-kid-1' }

  const origFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if (String(url) === 'https://www.googleapis.com/oauth2/v3/certs') {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return origFetch(url, init)
  }

  try {
    const env = {
      DB: db,
      ASSETS: { fetch: () => new Response('not found', { status: 404 }) },
      TELEGRAM_BOT_TOKEN: BOT_TOKEN,
      TELEGRAM_BOT_USERNAME: 'nudgeubot',
      GOOGLE_CLIENT_ID,
    }
    const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })

    // 1. CORS allowlist
    const goodCors = await req('/api/health', { headers: { origin: 'tasky://app' } })
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'tasky://app')
    const badCors = await req('/api/health', { headers: { origin: 'https://evil.example' } })
    assert.equal(badCors.headers.get('access-control-allow-origin'), null)

    // 2. Push SSRF & deviceSecret
    const ssrf = await req('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device: 'd1', secret: 'a'.repeat(64), endpoint: 'https://evil.example/hook', reminders: [] }),
    })
    assert.equal(ssrf.status, 400)

    const okSub = await req('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        device: 'd1',
        secret: 'a'.repeat(64),
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
        reminders: [{ key: 'k1', id: '1', at: Date.now() - 500, title: 'Due', body: 'Body' }],
      }),
    })
    assert.equal(okSub.status, 200)

    const hijackSub = await req('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device: 'd1', secret: 'b'.repeat(64), endpoint: 'https://fcm.googleapis.com/fcm/send/xyz', reminders: [] }),
    })
    assert.equal(hijackSub.status, 401)
    assert.deepEqual(await (await req('/api/push/due?device=d1')).json(), { reminders: [] })
    assert.equal((await (await req('/api/push/due?device=d1', { headers: { 'x-device-secret': 'a'.repeat(64) } })).json()).reminders.length, 1)

    // 3. Telegram relay + hashed session + 30-day TTL
    const tgStart = await (await req('/api/auth/telegram/start', { method: 'POST' })).json()
    const tgHtml = await (await req(`/api/auth/telegram/login?state=${tgStart.state}`)).text()
    assert.ok(tgHtml.includes('data-telegram-login="nudgeubot"'))

    const tgData = { id: 101, first_name: 'Kaleab', photo_url: 'javascript:alert(1)', auth_date: Math.floor(Date.now() / 1000) }
    const checkStr = Object.keys(tgData).sort().map((k) => `${k}=${tgData[k]}`).join('\n')
    const tgSecret = crypto.createHash('sha256').update(BOT_TOKEN).digest()
    const tgHash = crypto.createHmac('sha256', tgSecret).update(checkStr).digest('hex')
    assert.equal(
      (await req('/api/auth/telegram/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: tgStart.state, ...tgData, hash: tgHash }),
      })).status,
      200,
    )
    // Cross-provider claim must fail
    assert.equal(
      (await req('/api/auth/google/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: tgStart.state, claimSecret: tgStart.claimSecret }),
      })).status,
      401,
    )
    const tgClaim = await (
      await req('/api/auth/telegram/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: tgStart.state, claimSecret: tgStart.claimSecret }),
      })
    ).json()
    assert.equal(tgClaim.status, 'ok')
    assert.equal(tgClaim.user.photo, null)

    const sessRow = sqlite.prepare('SELECT token FROM sessions').get()
    assert.equal(sessRow.token, crypto.createHash('sha256').update(tgClaim.token).digest('hex'))
    sqlite.prepare('UPDATE sessions SET created_at = ?').run(Date.now() - 31 * 24 * 60 * 60 * 1000)
    assert.equal((await (await req('/api/me', { headers: { authorization: `Bearer ${tgClaim.token}` } })).json()).user, null)

    // 4. Google relay with real RS256 JWT
    const gStart = await (await req('/api/auth/google/start', { method: 'POST' })).json()
    const gHtml = await (await req(`/api/auth/google/login?state=${gStart.state}`)).text()
    assert.ok(gHtml.includes(GOOGLE_CLIENT_ID))

    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'test-kid-1' })).toString('base64url')
    const payload = Buffer.from(
      JSON.stringify({
        iss: 'https://accounts.google.com',
        aud: GOOGLE_CLIENT_ID,
        sub: 'google-sub-1',
        name: 'Kaleab Abduke',
        email: 'kaleab@example.com',
        picture: 'https://lh3.googleusercontent.com/a/photo',
        exp: Math.floor(Date.now() / 1000) + 3600,
      }),
    ).toString('base64url')
    const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url')
    const jwt = `${header}.${payload}.${sig}`

    assert.equal(
      (await req('/api/auth/google/complete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: gStart.state, credential: jwt }),
      })).status,
      200,
    )
    const gClaim = await (
      await req('/api/auth/google/claim', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ state: gStart.state, claimSecret: gStart.claimSecret }),
      })
    ).json()
    assert.equal(gClaim.status, 'ok')
    assert.equal(gClaim.user.provider, 'google')
    assert.equal(gClaim.user.name, 'Kaleab Abduke')

    // 5. Shared list 90-day expiry
    const share = await (
      await req('/api/share', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'List', tasks: [{ title: 'T1', notes: '', due: null, priority: 0, subtasks: [] }] }),
      })
    ).json()
    assert.equal((await req(`/api/share/${share.code}`)).status, 200)
    sqlite.prepare('UPDATE shared_lists SET created_at = ?').run(Date.now() - 91 * 24 * 60 * 60 * 1000)
    assert.equal((await req(`/api/share/${share.code}`)).status, 404)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('mergeStates preserves new tasks from both devices and honors deletions', async () => {
  const { mergeStates } = await loadTsModule('src/lib/sync.ts')
  const prefs = { scene: 'dusk', font: 'nunito', accent: 'blue', calendar: 'gregory', background: 'scene', theme: 'system' }
  const makeTask = (id, title, extra = {}) => ({
    id,
    title,
    notes: '',
    done: false,
    starred: false,
    due: null,
    listId: null,
    priority: 0,
    tags: [],
    subtasks: [],
    repeat: null,
    remindAt: null,
    order: 1,
    nextId: null,
    createdAt: 1,
    completedAt: null,
    ...extra,
  })

  const base = {
    tasks: [makeTask('t1', 'Shared'), makeTask('t2', 'Delete me on remote')],
    lists: [],
    tags: [],
    prefs,
  }
  const local = {
    tasks: [makeTask('t1', 'Shared'), makeTask('t2', 'Delete me on remote'), makeTask('t3', 'Created offline on iOS')],
    lists: [],
    tags: [],
    prefs,
    fired: ['t1:100'],
  }
  const remote = {
    tasks: [makeTask('t1', 'Shared', { starred: true }), makeTask('t4', 'Created on desktop')],
    lists: [],
    tags: [],
    prefs,
    fired: ['t4:200'],
  }

  const merged = mergeStates(base, local, remote)
  assert.deepEqual(
    merged.tasks.map((t) => t.id),
    ['t1', 't4', 't3'],
  )
  assert.equal(merged.tasks[0].starred, true)
  assert.deepEqual(merged.fired, ['t4:200', 't1:100'])
})

test('PUT /api/data prunes completed reminders across all push_devices for the same user', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { db } = makeD1Mock()
  const BOT_TOKEN = '123456:TEST_BOT_TOKEN'
  const env = { DB: db, TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_BOT_USERNAME: 'NudgeTestBot' }
  const req = (url, init = {}) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${url}`, init), env)

  const authDate = Math.floor(Date.now() / 1000)
  const data = { id: 99, first_name: 'Kaleab', auth_date: authDate }
  const checkString = Object.keys(data)
    .sort()
    .map((k) => `${k}=${data[k]}`)
    .join('\n')
  const secretKey = crypto.createHash('sha256').update(BOT_TOKEN).digest()
  const hash = crypto.createHmac('sha256', secretKey).update(checkString).digest('hex')
  const login = await (
    await req('/api/auth/telegram', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...data, hash }),
    })
  ).json()

  const future = Date.now() + 60_000
  const devSecret = 'b'.repeat(64)
  assert.equal(
    (await req('/api/push/subscribe', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${login.token}` },
      body: JSON.stringify({
        device: 'ios-pwa',
        secret: devSecret,
        endpoint: 'https://web.push.apple.com/sub-1',
        reminders: [{ key: `t1:${future}`, id: 't1', at: future, title: 'Ping', body: 'Due' }],
      }),
    })).status,
    200,
  )

  // Completing t1 in /api/data clears it from ios-pwa's push schedule immediately.
  assert.equal(
    (await req('/api/data', {
      method: 'PUT',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${login.token}` },
      body: JSON.stringify({
        json: JSON.stringify({
          tasks: [{ id: 't1', title: 'Ping', done: true, remindAt: future }],
          lists: [],
        }),
      }),
    })).status,
    200,
  )

  const status = await (
    await req('/api/push/status?device=ios-pwa', { headers: { 'x-device-secret': devSecret } })
  ).json()
  assert.equal(status.status.reminders, 0)
})

test('postbuild injects all client chunks into dist/client/sw.js and checkMe keeps session while offline', async () => {
  const swText = fs.readFileSync(path.join(ROOT, 'dist/client/sw.js'), 'utf8')
  assert.match(swText, /nudge-shell-[0-9a-f]{10}/)
  assert.match(swText, /\/assets\/index-[^"]+\.js/)
  assert.match(swText, /\/assets\/TaskDrawer-[^"]+\.js/)
  assert.match(swText, /\/assets\/SettingsSheet-[^"]+\.js/)

  const store = new Map([
    ['tasky:token', 'tok-123'],
    ['tasky:user', JSON.stringify({ name: 'Kaleab Abduke', username: null, photo: null, provider: 'google' })],
  ])
  const origWindow = globalThis.window
  const origStorage = globalThis.localStorage
  const origLocation = globalThis.location
  const origFetch = globalThis.fetch

  try {
    globalThis.localStorage = {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => store.set(k, v),
      removeItem: (k) => store.delete(k),
    }
    globalThis.window = { location: { origin: 'https://tasky-ovgbgk.freebuff.site' } }
    globalThis.location = { protocol: 'https:' }

    const { checkMe, loadCachedUser } = await loadTsModule('src/lib/account.ts')
    assert.equal(loadCachedUser()?.name, 'Kaleab Abduke')

    globalThis.fetch = async () => {
      throw new TypeError('Load failed')
    }
    const off = await checkMe()
    assert.equal(off.status, 'offline')
    assert.equal(store.get('tasky:token'), 'tok-123')
    assert.equal(loadCachedUser()?.name, 'Kaleab Abduke')

    globalThis.fetch = async () => new Response(JSON.stringify({ user: null }), { status: 200 })
    const out = await checkMe()
    assert.equal(out.status, 'signed_out')
    assert.equal(store.has('tasky:token'), false)
    assert.equal(store.has('tasky:user'), false)
  } finally {
    globalThis.fetch = origFetch
    globalThis.window = origWindow
    globalThis.localStorage = origStorage
    globalThis.location = origLocation
  }
})

test('Upcoming and date filters handle Tomorrow, Next 7 Days from today, and Later (today or later)', async () => {
  const { inView, taskScheduleKey } = await loadTsModule('src/app/store.ts')
  const { addDays, bucketOf, matchesDateFilter, todayKey } = await loadTsModule('src/lib/dates.ts')
  const today = todayKey()
  const yesterday = addDays(today, -1)
  const tomorrow = addDays(today, 1)
  const day6 = addDays(today, 6)
  const day7 = addDays(today, 7)
  const day20 = addDays(today, 20)
  const [y, m, d] = tomorrow.split('-').map(Number)
  const tomorrowMorning = new Date(y, m - 1, d, 9, 0, 0, 0).getTime()

  const baseTask = {
    notes: '',
    done: false,
    starred: false,
    listId: null,
    priority: 0,
    tags: [],
    subtasks: [],
    repeat: null,
    order: 1,
    nextId: null,
    createdAt: 1,
    completedAt: null,
  }

  const withDue = { ...baseTask, id: 'u1', title: 'Due tomorrow', due: tomorrow, remindAt: null }
  const reminderOnly = { ...baseTask, id: 'u2', title: 'Remind tomorrow', due: null, remindAt: tomorrowMorning }
  const dueToday = { ...baseTask, id: 't1', title: 'Due today', due: today, remindAt: null }
  const overdue = { ...baseTask, id: 't0', title: 'Overdue', due: yesterday, remindAt: null }

  assert.equal(inView(withDue, { kind: 'smart', id: 'upcoming' }), true)
  assert.equal(inView(reminderOnly, { kind: 'smart', id: 'upcoming' }), true)
  assert.equal(inView(dueToday, { kind: 'smart', id: 'upcoming' }), true)
  assert.equal(inView(overdue, { kind: 'smart', id: 'upcoming' }), false)
  assert.equal(bucketOf(taskScheduleKey(reminderOnly)), 'tomorrow')

  assert.equal(matchesDateFilter(tomorrow, 'tomorrow'), true)
  assert.equal(matchesDateFilter(today, 'tomorrow'), false)

  assert.equal(matchesDateFilter(today, 'week'), true)
  assert.equal(matchesDateFilter(tomorrow, 'week'), true)
  assert.equal(matchesDateFilter(day6, 'week'), true)
  assert.equal(matchesDateFilter(day7, 'week'), false)

  assert.equal(matchesDateFilter(today, 'later'), true)
  assert.equal(matchesDateFilter(tomorrow, 'later'), true)
  assert.equal(matchesDateFilter(day20, 'later'), true)
  assert.equal(matchesDateFilter(yesterday, 'later'), false)
})
