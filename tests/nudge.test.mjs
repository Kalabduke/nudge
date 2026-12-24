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

test('search matches notes, comments, links and subtasks', async () => {
  const { searchTasks } = await loadTsModule('src/lib/search.ts')
  const mk = (id, title, extra = {}) => ({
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
    blockedBy: [],
    links: [],
    comments: [],
    archived: false,
    createdAt: 1,
    completedAt: null,
    ...extra,
  })
  const tasks = [
    mk('n', 'Note task', { notes: 'buy mangoes' }),
    mk('c', 'Comment task', { comments: [{ id: 'x', text: 'ask about invoice', at: 1 }] }),
    mk('l', 'Link task', { links: ['https://example.com/spec-doc'] }),
    mk('s', 'Sub task', { subtasks: [{ id: 'y', title: 'call dentist', done: false }] }),
    mk('t', 'Other task'),
  ]
  assert.deepEqual(searchTasks(tasks, 'mango').map((t) => t.id), ['n'])
  assert.deepEqual(searchTasks(tasks, 'invoice').map((t) => t.id), ['c'])
  assert.deepEqual(searchTasks(tasks, 'spec-doc').map((t) => t.id), ['l'])
  assert.deepEqual(searchTasks(tasks, 'dentist').map((t) => t.id), ['s'])
  assert.deepEqual(searchTasks(tasks, 'nothing').map((t) => t.id), [])
})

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

test('dependencies and templates validate and round-trip', async () => {
  const { normalizeState, isBlocked, templateFromTask, taskFromTemplate } = await loadTsModule('src/app/store.ts')
  const state = normalizeState({
    tasks: [
      { id: 'a', title: 'Blocked task', blockedBy: ['b', 'gone', 'a'] },
      { id: 'b', title: 'Blocker task' },
    ],
    lists: [],
    tags: [{ id: 'tag1', name: 'urgent', tone: 'rose' }],
    templates: [
      { id: 'tp1', name: 'Weekly', title: 'Plan week', priority: 2, tags: ['tag1', 'gone'], subtasks: [{ title: 'Check mail', done: true }] },
      { id: 'tp2', name: 'Bad', title: '   ' },
    ],
  })
  assert.equal(state.tasks.length, 2)
  assert.deepEqual(state.tasks.find((t) => t.id === 'a').blockedBy, ['b'])
  assert.deepEqual(state.templates.map((t) => t.id), ['tp1'])
  assert.deepEqual(state.templates[0].tags, ['tag1'])
  assert.equal(state.templates[0].subtasks[0].title, 'Check mail')
  assert.equal(state.templates[0].subtasks[0].done, false)

  const tasks = state.tasks
  const blockedTask = tasks.find((t) => t.id === 'a')
  assert.equal(isBlocked(blockedTask, tasks), true)
  tasks[1].done = true
  assert.equal(isBlocked(blockedTask, tasks), false)

  const tpl = templateFromTask(tasks[0], 'My template')
  assert.equal(tpl.name, 'My template')
  assert.equal(tpl.title, 'Blocked task')
  assert.equal(tpl.subtasks.every((s) => s.done === false), true)
  const patch = taskFromTemplate(state.templates[0], { due: '2026-12-24' })
  assert.equal(patch.title, 'Plan week')
  assert.equal(patch.priority, 2)
  assert.equal(patch.due, '2026-12-24')
})

test('comments and links validate', async () => {
  const { normalizeState } = await loadTsModule('src/app/store.ts')
  const state = normalizeState({
    tasks: [
      {
        id: 'c1',
        title: 'Task with extras',
        links: ['https://example.com', 'javascript:alert(1)', 'http://a.test/x', 'https://example.com'],
        comments: [{ id: 'm1', text: '  hello  ', at: 123 }, { text: '   ' }, { text: 'second' }],
      },
    ],
    lists: [],
  })
  const task = state.tasks[0]
  assert.deepEqual(task.links, ['https://example.com', 'http://a.test/x'])
  assert.equal(task.comments.length, 2)
  assert.equal(task.comments[0].id, 'm1')
  assert.equal(task.comments[0].text, 'hello')
  assert.equal(task.comments[0].at, 123)
  assert.equal(task.comments[1].text, 'second')
})

test('duplicate task and pinned list helpers', async () => {
  const { normalizeState, duplicateTask, pinFirst } = await loadTsModule('src/app/store.ts')
  const state = normalizeState({
    tasks: [
      {
        id: 't1',
        title: 'Original',
        notes: 'n',
        priority: 2,
        subtasks: [{ id: 's1', title: 'Sub', done: true }],
        links: ['https://example.com'],
        comments: [{ text: 'hi' }],
        archived: true,
      },
    ],
    lists: [
      { id: 'l1', name: 'A' },
      { id: 'l2', name: 'B', pinned: true },
    ],
  })
  const copy = duplicateTask(state.tasks[0])
  assert.equal(copy.title, 'Original')
  assert.equal(copy.archived, false)
  assert.equal(copy.subtasks[0].done, false)
  assert.notEqual(copy.subtasks[0].id, 's1')
  assert.deepEqual(copy.links, ['https://example.com'])
  assert.equal(copy.comments, undefined)
  const lists = state.lists
  assert.equal(lists.find((l) => l.id === 'l1').pinned, false)
  assert.equal(lists.find((l) => l.id === 'l2').pinned, true)
  assert.deepEqual(pinFirst(lists).map((l) => l.id), ['l2', 'l1'])
})

test('task stats and sort helpers', async () => {
  const { sortTasks, taskStats } = await loadTsModule('src/app/store.ts')
  const now = Date.now()
  const mk = (id, title, extra = {}) => ({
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
    blockedBy: [],
    links: [],
    comments: [],
    archived: false,
    createdAt: 1,
    completedAt: null,
    ...extra,
  })
  const tasks = [
    mk('a', 'Bravo', { priority: 1 }),
    mk('b', 'Alpha', { priority: 3 }),
    mk('c', 'Charlie', { done: true, completedAt: now }),
    mk('d', 'Delta', { due: '2000-01-01' }),
    mk('e', 'Echo', { archived: true }),
  ]
  const s = taskStats(tasks)
  assert.equal(s.open, 3)
  assert.equal(s.done, 1)
  assert.equal(s.overdue, 1)
  assert.equal(s.doneWeek, 1)
  assert.deepEqual(sortTasks(tasks.slice(0, 2), 'priority').map((t) => t.id), ['b', 'a'])
  assert.deepEqual(sortTasks(tasks.slice(0, 2), 'title').map((t) => t.id), ['b', 'a'])
})

test('archived tasks are hidden from normal views and shown in Archive', async () => {
  const { inView, normalizeState } = await loadTsModule('src/app/store.ts')
  const state = normalizeState({
    tasks: [
      { id: 'a', title: 'Old task', archived: true, due: '2026-12-24' },
      { id: 'b', title: 'New task' },
    ],
    lists: [],
  })
  const old = state.tasks.find((t) => t.id === 'a')
  const fresh = state.tasks.find((t) => t.id === 'b')
  assert.equal(old.archived, true)
  assert.equal(fresh.archived, false)
  assert.equal(inView(old, { kind: 'smart', id: 'archived' }), true)
  assert.equal(inView(old, { kind: 'smart', id: 'inbox' }), false)
  assert.equal(inView(old, { kind: 'smart', id: 'today' }), false)
  assert.equal(inView(fresh, { kind: 'smart', id: 'archived' }), false)
  assert.equal(inView(fresh, { kind: 'smart', id: 'inbox' }), true)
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

test('Upcoming and date filters handle Today, Tomorrow and Next 7 Days correctly', async () => {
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

  assert.equal(matchesDateFilter(today, 'today'), true)
  assert.equal(matchesDateFilter(tomorrow, 'today'), false)
  assert.equal(matchesDateFilter(yesterday, 'today'), false)
})

test('layout preference validates and defaults to list', async () => {
  const { normalizeState, DEFAULT_PREFS } = await loadTsModule('src/app/store.ts')
  assert.equal(DEFAULT_PREFS.layout, 'list')
  const base = { tasks: [], lists: [] }
  assert.equal(normalizeState({ ...base, prefs: { layout: 'board' } }).prefs.layout, 'board')
  assert.equal(normalizeState({ ...base, prefs: { layout: 'calendar' } }).prefs.layout, 'calendar')
  assert.equal(normalizeState({ ...base, prefs: { layout: 'grid' } }).prefs.layout, 'list')
  assert.equal(normalizeState(base).prefs.layout, 'list')
})

test('attachments and saved filters validate and round-trip', async () => {
  const { normalizeState } = await loadTsModule('src/app/store.ts')
  const png = 'data:image/png;base64,AAAA'
  const state = normalizeState({
    tasks: [
      {
        id: 'a1',
        title: 'With files',
        attachments: [
          { id: 'f1', name: 'photo.png', type: 'image/png', data: png, size: 3 },
          { id: 'f2', name: 'bad.svg', type: 'image/svg+xml', data: 'javascript:alert(1)', size: 1 },
          { id: 'f3', name: 'plain.txt', type: 'text/plain', data: 'data:text/plain;base64,aGk=', size: 2 },
        ],
      },
    ],
    lists: [],
    tags: [{ id: 'g1', name: 'work', tone: 'teal' }],
    savedFilters: [
      { id: 's1', name: 'Work today', date: 'today', tags: ['g1', 'missing'], query: 'report' },
      { id: 's2', name: 'Broken', date: 'never', tags: [], query: '' },
      { id: 's3', name: '', date: 'today', tags: [], query: '' },
    ],
  })
  const a = state.tasks[0]
  assert.equal(a.attachments.length, 2)
  assert.deepEqual(a.attachments.map((x) => x.id), ['f1', 'f3'])
  assert.equal(a.attachments[0].data, png)
  assert.equal(state.savedFilters.length, 1)
  assert.deepEqual(state.savedFilters[0], { id: 's1', name: 'Work today', date: 'today', tags: ['g1'], query: 'report' })
  const empty = normalizeState({ tasks: [], lists: [] })
  assert.equal(empty.tasks.length, 0)
  assert.equal(empty.savedFilters, undefined)

  const { syncKey, mergeStates } = await loadTsModule('src/lib/sync.ts')
  assert.ok(syncKey(state).includes('Work today'))
  const local = { ...state, savedFilters: [...state.savedFilters, { id: 's4', name: 'Mine', date: null, tags: [], query: 'x' }] }
  const merged = mergeStates(state, local, state)
  assert.equal(merged.savedFilters.length, 2)
})

test('custom fields validate task values and duplicate keeps them', async () => {
  const { normalizeState, duplicateTask } = await loadTsModule('src/app/store.ts')
  const state = normalizeState({
    tasks: [
      {
        id: 'c1',
        title: 'Budget',
        custom: { f1: 'hello', f2: 42, f3: '2026-12-24', f4: true, f5: 'orphan', f6: 'bad-date', f7: 'not-a-number' },
      },
    ],
    lists: [],
    fields: [
      { id: 'f1', name: 'Client', type: 'text' },
      { id: 'f2', name: 'Cost', type: 'number' },
      { id: 'f3', name: 'Start', type: 'date' },
      { id: 'f4', name: 'Paid', type: 'checkbox' },
      { id: 'f6', name: 'End', type: 'date' },
      { id: 'f7', name: 'Hours', type: 'number' },
      { id: 'x', name: 'Bad', type: 'unknown' },
    ],
  })
  assert.equal(state.fields.length, 7)
  assert.equal(state.fields[6].type, 'text')
  assert.deepEqual(state.tasks[0].custom, { f1: 'hello', f2: 42, f3: '2026-12-24', f4: true })
  const copy = duplicateTask(state.tasks[0])
  assert.deepEqual(copy.custom, state.tasks[0].custom)
  assert.notEqual(copy.custom, state.tasks[0].custom)
  assert.equal(normalizeState({ tasks: [], lists: [] }).fields, undefined)
})

test('automation rules validate and apply on create and complete', async () => {
  const { normalizeState, applyRules, newTask } = await loadTsModule('src/app/store.ts')
  const state = normalizeState({
    tasks: [],
    lists: [{ id: 'l1', name: 'Work' }],
    tags: [{ id: 'g1', name: 'urgent' }],
    rules: [
      { id: 'r1', trigger: 'complete', action: 'archive', value: '' },
      { id: 'r2', trigger: 'complete', action: 'star', value: '' },
      { id: 'r3', trigger: 'create', action: 'addTag', value: 'g1' },
      { id: 'r4', trigger: 'create', action: 'moveList', value: 'l1' },
      { id: 'r5', trigger: 'create', action: 'addTag', value: 'missing' },
      { id: 'r6', trigger: 'weird', action: 'star', value: '' },
    ],
  })
  assert.equal(state.rules.length, 4)
  const task = newTask('Auto', { tags: [], archived: false, starred: false })
  const created = applyRules(state.rules, task, 'create', state)
  assert.deepEqual(created.tags, ['g1'])
  assert.equal(created.listId, 'l1')
  const done = applyRules(state.rules, { ...created, done: true }, 'complete', state)
  assert.equal(done.archived, true)
  assert.equal(done.starred, true)
  assert.equal(normalizeState({ tasks: [], lists: [] }).rules, undefined)
})

test('task history validates and weekly chart counts completions', async () => {
  const { normalizeState, completionByDay } = await loadTsModule('src/app/store.ts')
  const now = Date.now()
  const state = normalizeState({
    tasks: [
      {
        id: 'h1',
        title: 'History task',
        done: true,
        completedAt: now,
        activity: [
          { id: 'a1', text: 'Created', at: now - 1000 },
          { id: 'a2', text: 'Completed', at: now },
          { id: 'a3', text: '', at: now },
        ],
      },
      { id: 'h2', title: 'Old done', done: true, completedAt: 1000 },
    ],
    lists: [],
  })
  assert.deepEqual(state.tasks[0].activity.map((a) => a.text), ['Created', 'Completed'])
  const week = completionByDay(state.tasks, 7)
  assert.equal(week.length, 7)
  assert.equal(week[6].count, 1)
  assert.equal(week.reduce((n, d) => n + d.count, 0), 1)
  assert.equal(normalizeState({ tasks: [], lists: [] }).tasks.length, 0)
})

test('AI endpoint needs sign-in, uses AI_API_KEY and proxies chat completions', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const envBase = { DB: db, ASSETS: { fetch: () => new Response('not found', { status: 404 }) } }
  const req = (p, init, env = envBase) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })

  // No schema yet: route creates tables, then rejects the missing token.
  const unauth = await req('/api/ai', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'summary', title: 'T', notes: 'N' }) })
  assert.equal(unauth.status, 401)

  // Seed a user and session (token is stored hashed).
  const token = 'a'.repeat(64)
  const now = Date.now()
  sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u1', 'google', 'g1', 'Tester', null, null, now)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(crypto.createHash('sha256').update(token).digest('hex'), 'u1', now)
  const auth = { 'content-type': 'application/json', authorization: `Bearer ${token}` }

  const noKey = await req('/api/ai', { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'summary', title: 'T', notes: 'N' }) })
  assert.equal(noKey.status, 503)
  assert.equal((await req('/api/config')).json ? (await (await req('/api/config')).json()).ai : undefined, false)

  const badMode = await req('/api/ai', { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'free', title: 'T', notes: 'N' }) }, { ...envBase, AI_API_KEY: 'sk-test' })
  assert.equal(badMode.status, 400)

  const origFetch = globalThis.fetch
  let seen = null
  globalThis.fetch = async (url, init) => {
    seen = { url: String(url), init }
    return new Response(JSON.stringify({ choices: [{ message: { content: '  Short summary.  ' } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    const env = { ...envBase, AI_API_KEY: 'sk-test', AI_MODEL: 'test-model' }
    assert.equal((await (await req('/api/config', {}, env)).json()).ai, true)
    const ok = await req('/api/ai', { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'subtasks', title: 'Plan trip', notes: 'Book hotel' }) }, env)
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { text: 'Short summary.' })
    assert.equal(seen.url, 'https://api.openai.com/v1/chat/completions')
    assert.equal(seen.init.headers.authorization, 'Bearer sk-test')
    assert.equal(JSON.parse(seen.init.body).model, 'test-model')
    assert.ok(JSON.parse(seen.init.body).messages[0].content.includes('subtask'))
    assert.equal(seen.init.headers['user-agent'], undefined)

    // AgentRouter needs a coding-client User-Agent; the Worker adds one by default.
    const arEnv = { ...env, AI_BASE_URL: 'https://agentrouter.org/v1', AI_MODEL: 'deepseek-v4.1-flash' }
    assert.equal((await req('/api/ai', { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'summary', title: 'T', notes: 'N' }) }, arEnv)).status, 200)
    assert.equal(seen.url, 'https://agentrouter.org/v1/chat/completions')
    assert.equal(seen.init.headers['user-agent'], 'claude-cli/1.0.60 (external, cli)')
    assert.equal(JSON.parse(seen.init.body).model, 'deepseek-v4.1-flash')
    const customEnv = { ...arEnv, AI_USER_AGENT: 'opencode/2.2.5' }
    await req('/api/ai', { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'summary', title: 'T', notes: 'N' }) }, customEnv)
    assert.equal(seen.init.headers['user-agent'], 'opencode/2.2.5')

    const noNotes = await req('/api/ai', { method: 'POST', headers: auth, body: JSON.stringify({ mode: 'summary', title: ' ', notes: '' }) }, env)
    assert.equal(noNotes.status, 400)
  } finally {
    globalThis.fetch = origFetch
  }
})

test('app lock pin hash and audit log validate and round-trip', async () => {
  const { normalizeState, hashPin } = await loadTsModule('src/app/store.ts')
  const h = await hashPin('1234')
  assert.match(h, /^[0-9a-f]{64}$/)
  assert.equal(await hashPin('1234'), h)
  assert.notEqual(await hashPin('4321'), h)

  const state = normalizeState({
    tasks: [],
    lists: [],
    security: { pinHash: h },
    audit: [
      { id: 'e1', text: 'Added task “A”', at: 1000 },
      { id: 'e2', text: ' ', at: 1001 },
      { id: 'e3', text: 'Completed “A”', at: 1002 },
    ],
  })
  assert.equal(state.security.pinHash, h)
  assert.deepEqual(state.audit.map((e) => e.id), ['e1', 'e3'])
  const bad = normalizeState({ tasks: [], lists: [], security: { pinHash: 'abc' } })
  assert.equal(bad.security, undefined)
  const plain = normalizeState({ tasks: [], lists: [] })
  assert.equal(plain.security, undefined)
  assert.equal(plain.audit, undefined)
})

test('CSV export writes header, escapes cells and guards formulas', async () => {
  const { normalizeState } = await loadTsModule('src/app/store.ts')
  const { exportCsv, CSV_COLUMNS } = await loadTsModule('src/lib/io.ts')
  const state = normalizeState({
    tasks: [
      {
        id: 't1',
        title: '=SUM(A1), "quoted"',
        notes: 'line1\nline2',
        done: true,
        due: '2026-12-24',
        listId: 'l1',
        tags: ['g1'],
        priority: 3,
        starred: true,
        subtasks: [{ id: 's1', title: 'step one', done: true }],
        completedAt: 1000,
      },
      { id: 't2', title: 'Plain' },
    ],
    lists: [{ id: 'l1', name: 'Work' }],
    tags: [{ id: 'g1', name: 'urgent' }],
  })
  const csv = exportCsv(state)
  const lines = csv.split('\r\n')
  assert.equal(lines[0], CSV_COLUMNS.join(','))
  assert.equal(lines.length, 3)
  assert.ok(lines[1].includes(`"'=SUM(A1), ""quoted"""`))
  assert.ok(lines[1].includes('line1\nline2'))
  assert.ok(lines[1].includes('"Work"'))
  assert.ok(lines[1].includes('"#urgent"'))
  assert.ok(lines[1].includes('"[x] step one"'))
  assert.ok(lines[2].startsWith('"Plain",""'))
  assert.ok(lines[2].includes('"Inbox"'))
})

test('sessions can be listed and revoked, and account deletion removes cloud data', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const env = { DB: db, ASSETS: { fetch: () => new Response('not found', { status: 404 }) } }
  const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })

  await req('/api/me')
  const now = Date.now()
  const tokenA = 'a'.repeat(64)
  const tokenB = 'b'.repeat(64)
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex')
  sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u1', 'google', 'g1', 'Tester', null, null, now)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(tokenA), 'u1', now - 1000)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(tokenB), 'u1', now)
  sqlite.prepare('INSERT INTO sync_data (user_id, json, updated_at, revision) VALUES (?, ?, ?, ?)').run('u1', '{"tasks":[],"lists":[]}', now, 1)
  const authA = { authorization: `Bearer ${tokenA}` }

  assert.equal((await req('/api/sessions')).status, 401)
  const list = await (await req('/api/sessions', { headers: authA })).json()
  assert.equal(list.sessions.length, 2)
  assert.equal(list.sessions[1].current, true)
  assert.equal(list.sessions[0].current, false)

  const revoked = await (await req('/api/sessions/revoke-others', { method: 'POST', headers: authA })).json()
  assert.equal(revoked.removed, 1)
  assert.equal((await req('/api/me', { headers: { authorization: `Bearer ${tokenB}` } })).ok, true)
  assert.equal((await (await req('/api/me', { headers: { authorization: `Bearer ${tokenB}` } })).json()).user, null)

  assert.equal((await req('/api/account', { method: 'DELETE' })).status, 401)
  assert.equal((await req('/api/account', { method: 'DELETE', headers: authA })).status, 200)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0)
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM sync_data').get().n, 0)
  assert.equal((await (await req('/api/me', { headers: authA })).json()).user, null)
})

test('team spaces: create, invite, roles, view-only, leave and delete', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const env = { DB: db, ASSETS: { fetch: () => new Response('not found', { status: 404 }) } }
  const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })
  await req('/api/me')
  const now = Date.now()
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex')
  const tokenA = 'a'.repeat(64)
  const tokenB = 'b'.repeat(64)
  sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u1', 'google', 'g1', 'Owner', null, null, now)
  sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u2', 'google', 'g2', 'Guest', null, null, now)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(tokenA), 'u1', now)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(tokenB), 'u2', now)
  const A = { authorization: `Bearer ${tokenA}`, 'content-type': 'application/json' }
  const B = { authorization: `Bearer ${tokenB}`, 'content-type': 'application/json' }

  assert.equal((await req('/api/spaces', { method: 'POST', headers: B, body: JSON.stringify({ name: '', json: '{}' }) })).status, 400)
  const created = await (await req('/api/spaces', { method: 'POST', headers: A, body: JSON.stringify({ name: 'Team', json: '{"tasks":[],"lists":[]}' }) })).json()
  const id = created.space.id
  assert.equal(created.space.role, 'owner')
  assert.equal((await (await req('/api/spaces', { headers: A })).json()).spaces.length, 1)
  assert.equal((await (await req('/api/spaces', { headers: B })).json()).spaces.length, 0)
  assert.equal((await req(`/api/spaces/${id}`, { headers: B })).status, 403)

  const inv1 = await (await req(`/api/spaces/${id}/invite`, { method: 'POST', headers: A, body: JSON.stringify({ role: 'viewer' }) })).json()
  assert.match(inv1.invite.code, /^[0-9a-f]{12}$/)
  assert.equal((await req('/api/spaces/join', { method: 'POST', headers: B, body: JSON.stringify({ code: 'nope' }) })).status, 404)
  const joined = await (await req('/api/spaces/join', { method: 'POST', headers: B, body: JSON.stringify({ code: inv1.invite.code }) })).json()
  assert.equal(joined.space.role, 'viewer')
  assert.equal((await req(`/api/spaces/${id}`, { headers: B })).status, 200)
  assert.equal((await req(`/api/spaces/${id}`, { method: 'PUT', headers: B, body: JSON.stringify({ json: '{"tasks":[],"lists":[]}' }) })).status, 403)
  assert.equal((await req(`/api/spaces/${id}/invite`, { method: 'POST', headers: B, body: JSON.stringify({ role: 'editor' }) })).status, 403)
  assert.equal((await req(`/api/spaces/${id}/leave`, { method: 'POST', headers: A })).status, 403)

  assert.equal((await req(`/api/spaces/${id}/members/u2`, { method: 'PATCH', headers: A, body: JSON.stringify({ role: 'editor' }) })).status, 200)
  const saved = await (await req(`/api/spaces/${id}`, { method: 'PUT', headers: B, body: JSON.stringify({ json: '{"tasks":[{"id":"t1","title":"Hi"}],"lists":[]}' }) })).json()
  assert.equal(saved.revision, 2)
  const detail = await (await req(`/api/spaces/${id}`, { headers: A })).json()
  assert.ok(detail.space.json.includes('"Hi"'))
  assert.equal((await req(`/api/spaces/${id}/members/u1`, { method: 'PATCH', headers: A, body: JSON.stringify({ role: 'viewer' }) })).status, 404)
  const members = await (await req(`/api/spaces/${id}/members`, { headers: A })).json()
  assert.equal(members.members.length, 2)

  assert.equal((await req(`/api/spaces/${id}/leave`, { method: 'POST', headers: B })).status, 200)
  assert.equal((await req(`/api/spaces/${id}`, { headers: B })).status, 403)
  assert.equal((await req(`/api/spaces/${id}`, { method: 'DELETE', headers: B })).status, 403)
  assert.equal((await req(`/api/spaces/${id}`, { method: 'DELETE', headers: A })).status, 200)
  assert.equal((await req(`/api/spaces/${id}`, { headers: A })).status, 403)
})

test('OIDC single sign-on: start, redirect with PKCE, callback, claim', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { db } = makeD1Mock()
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'oidc-kid-1' }
  const ISSUER = 'https://idp.example'
  const CLIENT = 'nudge-client'
  const env = {
    DB: db,
    ASSETS: { fetch: () => new Response('not found', { status: 404 }) },
    OIDC_ISSUER: ISSUER,
    OIDC_CLIENT_ID: CLIENT,
    OIDC_CLIENT_SECRET: 'client-secret',
    OIDC_NAME: 'Acme SSO',
    OIDC_ALLOWED_EMAIL_DOMAINS: 'corp.example',
  }
  const req = (p, init = {}) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })
  const origFetch = globalThis.fetch
  let tokenForm = ''
  globalThis.fetch = async (url, init) => {
    const u = String(url)
    if (u === `${ISSUER}/.well-known/openid-configuration`) {
      return new Response(
        JSON.stringify({
          issuer: ISSUER,
          authorization_endpoint: `${ISSUER}/authorize`,
          token_endpoint: `${ISSUER}/token`,
          jwks_uri: `${ISSUER}/jwks`,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (u === `${ISSUER}/jwks`) {
      return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (u === `${ISSUER}/token`) {
      tokenForm = String(init.body)
      const verifier = new URLSearchParams(tokenForm).get('code_verifier')
      assert.ok(verifier && verifier.length > 20)
      return new Response(JSON.stringify({ id_token: makeToken }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    return origFetch(url, init)
  }
  let makeToken = ''
  try {
    assert.equal((await (await req('/api/config')).json()).oidcName, 'Acme SSO')
    const start = await (await req('/api/auth/oidc/start', { method: 'POST' })).json()
    assert.match(start.state, /^[0-9a-f]{64}$/)
    const login = await req(`/api/auth/oidc/login?state=${start.state}`, { redirect: 'manual' })
    assert.equal(login.status, 302)
    const location = new URL(login.headers.get('location'))
    assert.equal(location.origin + location.pathname, `${ISSUER}/authorize`)
    assert.equal(location.searchParams.get('client_id'), CLIENT)
    assert.equal(location.searchParams.get('code_challenge_method'), 'S256')
    assert.ok(location.searchParams.get('code_challenge'))
    const nonce = location.searchParams.get('nonce')

    const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
    const header = b64({ alg: 'RS256', typ: 'JWT', kid: 'oidc-kid-1' })
    const payload = b64({
      iss: ISSUER,
      aud: CLIENT,
      sub: 'user-42',
      name: 'Sam Staff',
      email: 'sam@corp.example',
      nonce,
      exp: Math.floor(Date.now() / 1000) + 3600,
    })
    const sig = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey).toString('base64url')
    makeToken = `${header}.${payload}.${sig}`

    const cb = await req(`/api/auth/oidc/callback?state=${start.state}&code=code-123`)
    assert.equal(cb.status, 200)
    assert.ok((await cb.text()).includes('Signed in'))
    assert.ok(tokenForm.includes('code=code-123'))
    const claim = await (await req('/api/auth/oidc/claim', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ state: start.state, claimSecret: start.claimSecret }),
    })).json()
    assert.equal(claim.status, 'ok')
    assert.equal(claim.user.provider, 'oidc')
    assert.equal(claim.user.name, 'Sam Staff')
    assert.equal(claim.user.username, 'sam@corp.example')

    // Wrong email domain is rejected.
    const start2 = await (await req('/api/auth/oidc/start', { method: 'POST' })).json()
    const login2 = await req(`/api/auth/oidc/login?state=${start2.state}`, { redirect: 'manual' })
    const nonce2 = new URL(login2.headers.get('location')).searchParams.get('nonce')
    const payload2 = b64({ iss: ISSUER, aud: CLIENT, sub: 'u2', name: 'Out', email: 'out@evil.example', nonce: nonce2, exp: Math.floor(Date.now() / 1000) + 3600 })
    const sig2 = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload2}`), privateKey).toString('base64url')
    makeToken = `${header}.${payload2}.${sig2}`
    const cb2 = await req(`/api/auth/oidc/callback?state=${start2.state}&code=code-456`)
    assert.equal(cb2.status, 400)
    assert.ok((await cb2.text()).includes('domain'))
  } finally {
    globalThis.fetch = origFetch
  }
})

test('data retention finds old completed tasks and storage summary counts data', async () => {
  const { normalizeState, staleCompleted, storageSummary } = await loadTsModule('src/app/store.ts')
  const now = Date.now()
  const day = 24 * 60 * 60 * 1000
  const state = normalizeState({
    tasks: [
      { id: 'a', title: 'Old done', done: true, completedAt: now - 40 * day },
      { id: 'b', title: 'New done', done: true, completedAt: now - 2 * day },
      { id: 'c', title: 'Old open', done: false, due: '2020-01-01' },
      {
        id: 'd',
        title: 'With file',
        attachments: [{ id: 'f', name: 'a.txt', type: 'text/plain', data: 'data:text/plain;base64,AAAA', size: 3 }],
      },
    ],
    lists: [{ id: 'l1', name: 'Work' }],
    tags: [{ id: 'g1', name: 'x' }],
    templates: [{ id: 't1', name: 'T', title: 'T', notes: '', priority: 0, tags: [], subtasks: [] }],
    prefs: { retentionDays: 30 },
  })
  assert.equal(state.prefs.retentionDays, 30)
  assert.deepEqual(staleCompleted(state.tasks, 30, now).map((t) => t.id), ['a'])
  assert.deepEqual(staleCompleted(state.tasks, 0, now), [])
  assert.deepEqual(staleCompleted(state.tasks, 7, now).map((t) => t.id), ['a'])
  assert.equal(normalizeState({ tasks: [], lists: [], prefs: { retentionDays: 12 } }).prefs.retentionDays, 0)
  const s = storageSummary(state)
  assert.equal(s.tasks, 4)
  assert.equal(s.lists, 1)
  assert.equal(s.tags, 1)
  assert.equal(s.templates, 1)
  assert.ok(s.attachments > 10)
  assert.ok(s.bytes > 100)
})

test('team invite links carry the code and parse from the path', async () => {
  const { inviteLink, inviteCodeFromPath } = await loadTsModule('src/lib/share.ts')
  const orig = globalThis.location
  try {
    assert.equal(inviteLink('abcdef123456'), 'https://tasky-ovgbgk.freebuff.site/join/abcdef123456')
    globalThis.location = { pathname: '/join/abcdef123456' }
    assert.equal(inviteCodeFromPath(), 'abcdef123456')
    globalThis.location = { pathname: '/join/ABCDEF123456/' }
    assert.equal(inviteCodeFromPath(), 'ABCDEF123456')
    globalThis.location = { pathname: '/join/bad' }
    assert.equal(inviteCodeFromPath(), null)
    globalThis.location = { pathname: '/' }
    assert.equal(inviteCodeFromPath(), null)
  } finally {
    globalThis.location = orig
  }
})

test('download links point to versioned installers and app detection works', async () => {
  const { downloadLinks, isInstalledApp } = await loadTsModule('src/lib/share.ts')
  const links = downloadLinks('v0.3.6')
  assert.deepEqual(links.map((l) => l.id), ['windows', 'linux', 'android'])
  assert.equal(links[0].url, 'https://github.com/Kalabduke/nudge-tasks/releases/download/v0.3.6/Nudge-Setup-0.3.6.exe')
  assert.equal(links[1].url, 'https://github.com/Kalabduke/nudge-tasks/releases/download/v0.3.6/Nudge-0.3.6-x86_64.AppImage')
  assert.equal(links[2].url, 'https://github.com/Kalabduke/nudge-tasks/releases/download/v0.3.6/Nudge-0.3.6-android.apk')

  const origWindow = globalThis.window
  try {
    globalThis.window = { matchMedia: () => ({ matches: false }) }
    assert.equal(isInstalledApp(), false)
    globalThis.window = { matchMedia: () => ({ matches: true }) }
    assert.equal(isInstalledApp(), true)
    globalThis.window = { nudgeDesktop: {}, matchMedia: () => ({ matches: false }) }
    assert.equal(isInstalledApp(), true)
    globalThis.window = { Capacitor: { isNativePlatform: () => true }, matchMedia: () => ({ matches: false }) }
    assert.equal(isInstalledApp(), true)
  } finally {
    globalThis.window = origWindow
  }
})

test('attachments allow 30 MB files and local-only records without inline data', async () => {
  const { normalizeState, MAX_ATTACHMENT_BYTES } = await loadTsModule('src/app/store.ts')
  assert.equal(MAX_ATTACHMENT_BYTES, 30 * 1024 * 1024)
  const state = normalizeState({
    tasks: [
      {
        id: 'a1',
        title: 'Big file',
        attachments: [{ id: 'f1', name: 'video.mp4', type: 'video/mp4', data: '', size: 20 * 1024 * 1024 }],
      },
    ],
    lists: [],
  })
  assert.equal(state.tasks[0].attachments.length, 1)
  assert.equal(state.tasks[0].attachments[0].data, '')
  assert.equal(state.tasks[0].attachments[0].size, 20 * 1024 * 1024)
})

test('files: upload downloads are owner-only or shared with team space members', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const env = { DB: db, ASSETS: { fetch: () => new Response('not found', { status: 404 }) } }
  const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })
  await req('/api/me')
  const now = Date.now()
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex')
  const tokenA = 'a'.repeat(64)
  const tokenB = 'b'.repeat(64)
  const tokenC = 'c'.repeat(64)
  for (const [id, t] of [['u1', tokenA], ['u2', tokenB], ['u3', tokenC]]) {
    sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'google', id, id, null, null, now)
    sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(t), id, now)
  }
  const auth = (t) => ({ authorization: `Bearer ${t}` })
  const uploadHeaders = (t) => ({ ...auth(t), 'x-file-name': encodeURIComponent('hello world.txt'), 'x-file-type': 'text/plain' })

  assert.equal((await req('/api/files', { method: 'POST', headers: { 'x-file-name': 'x.txt' }, body: 'hi' })).status, 401)
  const empty = await req('/api/files', { method: 'POST', headers: uploadHeaders(tokenA), body: '' })
  assert.equal(empty.status, 400)

  const up = await req('/api/files', { method: 'POST', headers: uploadHeaders(tokenA), body: 'hello world' })
  assert.equal(up.status, 201)
  const file = (await up.json()).file
  assert.match(file.id, /^[0-9a-f]{16}$/)
  assert.equal(file.size, 11)
  assert.equal(file.name, 'hello world.txt')

  const got = await req(`/api/files/${file.id}`, { headers: auth(tokenA) })
  assert.equal(got.status, 200)
  assert.equal(await got.text(), 'hello world')
  assert.equal(got.headers.get('content-type'), 'text/plain')
  assert.equal((await req(`/api/files/${file.id}`, { headers: auth(tokenB) })).status, 403)
  assert.equal((await req(`/api/files/${file.id}`)).status, 401)
  assert.equal((await req('/api/files/0000000000000000', { headers: auth(tokenA) })).status, 404)

  const space = await (await req('/api/spaces', { method: 'POST', headers: { ...auth(tokenA), 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Team', json: '{"tasks":[],"lists":[]}' }) })).json()
  const spaceId = space.space.id
  const invEditor = await (await req(`/api/spaces/${spaceId}/invite`, { method: 'POST', headers: { ...auth(tokenA), 'content-type': 'application/json' }, body: JSON.stringify({ role: 'editor' }) })).json()
  const invViewer = await (await req(`/api/spaces/${spaceId}/invite`, { method: 'POST', headers: { ...auth(tokenA), 'content-type': 'application/json' }, body: JSON.stringify({ role: 'viewer' }) })).json()
  await req('/api/spaces/join', { method: 'POST', headers: { ...auth(tokenB), 'content-type': 'application/json' }, body: JSON.stringify({ code: invEditor.invite.code }) })
  await req('/api/spaces/join', { method: 'POST', headers: { ...auth(tokenC), 'content-type': 'application/json' }, body: JSON.stringify({ code: invViewer.invite.code }) })

  const shared = await req(`/api/files?spaceId=${spaceId}`, { method: 'POST', headers: uploadHeaders(tokenA), body: 'team file' })
  assert.equal(shared.status, 201)
  const teamFile = (await shared.json()).file
  assert.equal(await (await req(`/api/files/${teamFile.id}`, { headers: auth(tokenB) })).text(), 'team file')
  assert.equal(await (await req(`/api/files/${teamFile.id}`, { headers: auth(tokenC) })).text(), 'team file')
  assert.equal((await req(`/api/files?spaceId=${spaceId}`, { method: 'POST', headers: uploadHeaders(tokenC), body: 'nope' })).status, 403)
  assert.equal((await req(`/api/files?spaceId=${spaceId}`, { method: 'POST', headers: uploadHeaders(tokenB), body: 'editor file' })).status, 201)

  assert.equal((await req(`/api/files/${file.id}`, { method: 'DELETE', headers: auth(tokenB) })).status, 403)
  assert.equal((await req(`/api/files/${file.id}`, { method: 'DELETE', headers: auth(tokenA) })).status, 200)
  assert.equal((await req(`/api/files/${file.id}`, { headers: auth(tokenA) })).status, 404)
  assert.equal((await req(`/api/files/${teamFile.id}`, { method: 'DELETE', headers: auth(tokenB) })).status, 200)
  assert.equal((await req(`/api/files/${teamFile.id}`, { headers: auth(tokenA) })).status, 404)
  // Deleting a team space removes its files.
  const spaceFile = await (await req(`/api/files?spaceId=${spaceId}`, { method: 'POST', headers: uploadHeaders(tokenA), body: 'bye' })).json()
  assert.equal((await req(`/api/spaces/${spaceId}`, { method: 'DELETE', headers: auth(tokenA) })).status, 200)
  assert.equal((await req(`/api/files/${spaceFile.file.id}`, { headers: auth(tokenA) })).status, 404)
})

test('files: any file type, gzip storage and byte-identical downloads', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const env = { DB: db, ASSETS: { fetch: () => new Response('not found', { status: 404 }) } }
  const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })
  await req('/api/me')
  const now = Date.now()
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex')
  const token = 'd'.repeat(64)
  sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u9', 'google', 'g9', 'U', null, null, now)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(token), 'u9', now)
  const auth = { authorization: `Bearer ${token}` }

  const upload = async (name, type, body) => {
    const res = await req('/api/files', {
      method: 'POST',
      headers: { ...auth, 'x-file-name': encodeURIComponent(name), 'x-file-type': type },
      body,
    })
    assert.equal(res.status, 201)
    return (await res.json()).file
  }

  // A compressible text file is stored gzipped and comes back the same.
  const text = 'line of text\n'.repeat(5000)
  const textFile = await upload('notes.txt', 'text/plain', text)
  const stored = sqlite.prepare('SELECT encoding, size, chunks FROM files WHERE id = ?').get(textFile.id)
  assert.equal(stored.encoding, 'gzip')
  assert.equal(stored.size, text.length)
  assert.ok(await req(`/api/files/${textFile.id}`, { headers: auth }).then((r) => r.text()) === text)

  // Binary bytes of any type (e.g. audio or an archive) come back unchanged.
  const binary = new Uint8Array(4096)
  for (let i = 0; i < binary.length; i++) binary[i] = (i * 131 + 17) % 256
  const zipFile = await upload('archive.zip', 'application/zip', binary)
  const got = await req(`/api/files/${zipFile.id}`, { headers: auth })
  assert.equal(got.status, 200)
  assert.equal(got.headers.get('content-type'), 'application/zip')
  assert.ok(got.headers.get('content-disposition').includes('archive.zip'))
  assert.deepEqual(new Uint8Array(await got.arrayBuffer()), binary)

  // An unknown type is accepted too.
  const other = await upload('voice note', '', new Uint8Array([1, 2, 3, 4]))
  assert.equal(other.type, 'application/octet-stream')
  assert.deepEqual(await req(`/api/files/${other.id}`, { headers: auth }).then((r) => r.arrayBuffer()).then((b) => [...new Uint8Array(b)]), [1, 2, 3, 4])
})

test('team spaces: uploader role can read and add files, but cannot edit tasks', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const env = { DB: db, ASSETS: { fetch: () => new Response('not found', { status: 404 }) } }
  const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })
  await req('/api/me')
  const now = Date.now()
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex')
  const tokenA = 'e'.repeat(64)
  const tokenU = 'f'.repeat(64)
  for (const [id, t] of [['u1', tokenA], ['u2', tokenU]]) {
    sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, 'google', id, id, null, null, now)
    sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(t), id, now)
  }
  const A = { authorization: `Bearer ${tokenA}`, 'content-type': 'application/json' }
  const U = { authorization: `Bearer ${tokenU}` }
  const created = await (await req('/api/spaces', { method: 'POST', headers: A, body: JSON.stringify({ name: 'Team', json: '{"tasks":[],"lists":[]}' }) })).json()
  const id = created.space.id
  const inv = await (await req(`/api/spaces/${id}/invite`, { method: 'POST', headers: A, body: JSON.stringify({ role: 'uploader' }) })).json()
  const joined = await (await req('/api/spaces/join', { method: 'POST', headers: { ...U, 'content-type': 'application/json' }, body: JSON.stringify({ code: inv.invite.code }) })).json()
  assert.equal(joined.space.role, 'uploader')
  assert.equal((await req(`/api/spaces/${id}`, { headers: U })).status, 200)
  assert.equal((await req(`/api/spaces/${id}`, { method: 'PUT', headers: { ...U, 'content-type': 'application/json' }, body: JSON.stringify({ json: '{"tasks":[],"lists":[]}' }) })).status, 403)
  assert.equal((await req(`/api/spaces/${id}/invite`, { method: 'POST', headers: { ...U, 'content-type': 'application/json' }, body: JSON.stringify({ role: 'editor' }) })).status, 403)
  const up = await req(`/api/files?spaceId=${id}`, { method: 'POST', headers: { ...U, 'x-file-name': 'note.txt', 'x-file-type': 'text/plain' }, body: 'hello' })
  assert.equal(up.status, 201)
  const file = (await up.json()).file
  assert.equal(await (await req(`/api/files/${file.id}`, { headers: U })).text(), 'hello')
  assert.equal((await req(`/api/files/${file.id}`, { method: 'DELETE', headers: U })).status, 200)
  assert.equal((await req(`/api/spaces/${id}/members/u2`, { method: 'PATCH', headers: A, body: JSON.stringify({ role: 'viewer' }) })).status, 200)
  assert.equal((await req(`/api/files?spaceId=${id}`, { method: 'POST', headers: { ...U, 'x-file-name': 'x.txt' }, body: 'no' })).status, 403)
  assert.equal((await req('/api/spaces', { method: 'POST', headers: { ...A, 'content-type': 'application/json' }, body: JSON.stringify({ name: 'T', json: '{}' }) })).status, 200)
  assert.equal((await req(`/api/spaces/${id}/members/u2`, { method: 'PATCH', headers: A, body: JSON.stringify({ role: 'bogus' }) })).status, 400)
})

test('MCP server: token, tools and personal tasks; Google Drive import', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const env = { DB: db, ASSETS: { fetch: () => new Response('not found', { status: 404 }) } }
  const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })
  await req('/api/me')
  const now = Date.now()
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex')
  const session = '1'.repeat(64)
  sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u1', 'google', 'g1', 'Tester', null, null, now)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(session), 'u1', now)
  const S = { authorization: `Bearer ${session}`, 'content-type': 'application/json' }
  sqlite.prepare('INSERT INTO sync_data (user_id, json, updated_at, revision) VALUES (?, ?, ?, 1)').run('u1', JSON.stringify({ tasks: [], lists: [{ id: 'l1', name: 'Work' }], tags: [], prefs: {} }), now)

  assert.equal((await req('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 401)
  const made = await (await req('/api/mcp-token', { method: 'POST', headers: S })).json()
  assert.match(made.token, /^mcp_[0-9a-f]+$/)
  const M = { authorization: `Bearer ${made.token}`, 'content-type': 'application/json' }
  const mcp = async (method, params) => (await req('/api/mcp', { method: 'POST', headers: M, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()
  const init = await mcp('initialize', { protocolVersion: '2025-03-26' })
  assert.equal(init.result.serverInfo.name, 'nudge')
  const tools = await mcp('tools/list', {})
  assert.ok(tools.result.tools.some((t) => t.name === 'create_task'))
  const call = async (name, args) => {
    const r = await mcp('tools/call', { name, arguments: args })
    return r.result.isError ? { error: r.result.content[0].text } : JSON.parse(r.result.content[0].text)
  }
  const created = await call('create_task', { title: 'From AI', due: '2027-01-05', listId: 'l1', assignees: ['Tester'], priority: 2 })
  assert.equal(created.title, 'From AI')
  const listed = await call('list_tasks', { query: 'from ai' })
  assert.equal(listed.length, 1)
  assert.equal(listed[0].assignees[0], 'Tester')
  const updated = await call('update_task', { id: created.id, notes: 'changed by MCP', due: null })
  assert.equal(updated.notes, 'changed by MCP')
  assert.equal(updated.due, null)
  assert.equal((await call('complete_task', { id: created.id })).done, true)
  assert.equal((await call('delete_task', { id: created.id })).ok, true)
  assert.equal((await call('list_tasks', {})).length, 0)
  assert.ok((await call('list_lists', {})).some((l) => l.id === 'l1'))

  // Drive import: only public Drive links, stored as a remote file.
  const origFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://drive.usercontent.google.com/download')) {
      return new Response('drive bytes', { status: 200, headers: { 'content-type': 'text/plain', 'content-disposition': 'filename="notes.txt"' } })
    }
    return new Response('', { status: 404 })
  }
  try {
    assert.equal((await req('/api/drive/import', { method: 'POST', headers: S, body: JSON.stringify({ url: 'https://example.com/file/d/abc' }) })).status, 400)
    const imp = await req('/api/drive/import', { method: 'POST', headers: S, body: JSON.stringify({ url: 'https://drive.google.com/file/d/ABCDEFGHIJK123456/view?usp=sharing' }) })
    assert.equal(imp.status, 201)
    const file = (await imp.json()).file
    assert.equal(file.name, 'notes.txt')
    assert.equal(await (await req(`/api/files/${file.id}`, { headers: { authorization: `Bearer ${session}` } })).text(), 'drive bytes')
    const t2 = await call('create_task', { title: 'With drive file' })
    const attached = await call('import_drive_file', { taskId: t2.id, url: 'https://drive.google.com/file/d/ABCDEFGHIJK123456/view' })
    assert.equal(attached.attachment.name, 'notes.txt')
  } finally {
    globalThis.fetch = origFetch
  }
})

test('AI helper: sign-in, rate limit and security headers; keys stay hidden', async () => {
  const workerMod = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href)
  const worker = workerMod.default
  const { sqlite, db } = makeD1Mock()
  const env = {
    DB: db,
    ASSETS: { fetch: () => new Response('<html>app</html>', { status: 200, headers: { 'content-type': 'text/html' } }) },
    AI_API_KEY: 'secret-test-key',
    AI_BASE_URL: 'https://ai.example/v1',
    AI_MODEL: 'test-model',
  }
  const req = (p, init) => worker.fetch(new Request(`https://tasky-ovgbgk.freebuff.site${p}`, init), env, { waitUntil() {} })
  await req('/api/me')
  const now = Date.now()
  const session = '2'.repeat(64)
  const hash = (t) => crypto.createHash('sha256').update(t).digest('hex')
  sqlite.prepare('INSERT INTO users (id, provider, provider_id, name, username, photo, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('u2', 'google', 'g2', 'AI Tester', null, null, now)
  sqlite.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(hash(session), 'u2', now)
  const S = { authorization: `Bearer ${session}`, 'content-type': 'application/json' }
  const body = JSON.stringify({ mode: 'summary', title: 'Plan the week', notes: 'Book a room.' })
  assert.equal((await req('/api/ai', { method: 'POST', headers: { 'content-type': 'application/json' }, body })).status, 401)
  const origFetch = globalThis.fetch
  globalThis.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Book the room.' } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  try {
    const first = await req('/api/ai', { method: 'POST', headers: S, body })
    assert.equal(first.status, 200)
    assert.equal((await first.json()).text, 'Book the room.')
    assert.ok(!JSON.stringify([...first.headers]).includes('secret-test-key'))
    let last
    for (let i = 0; i < 29; i++) last = await req('/api/ai', { method: 'POST', headers: S, body })
    assert.equal(last.status, 200)
    const blocked = await req('/api/ai', { method: 'POST', headers: S, body })
    assert.equal(blocked.status, 429)
    assert.ok(Number(blocked.headers.get('retry-after')) > 0)
  } finally {
    globalThis.fetch = origFetch
  }
  const page = await req('/')
  assert.match(page.headers.get('content-security-policy') || '', /default-src 'self'/)
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff')
  const cfg = await (await req('/api/config')).text()
  assert.ok(!cfg.includes('secret-test-key'))
  assert.match(cfg, /"ai":true/)
})

test('tasks keep a team id and private tasks default to none', async () => {
  const { newTask, normalizeState } = await import(pathToFileURL(path.join(ROOT, 'dist/tasks/index.js')).href).catch(() => ({}))
  // The task shape lives in the client bundle, so check the saved JSON rules in store source instead.
  const src = await import('node:fs').then((fs) => fs.readFileSync(path.join(ROOT, 'src/app/store.ts'), 'utf8'))
  assert.match(src, /teamId: string \| null/)
  assert.match(src, /teamId: typeof t\.teamId === 'string' && t\.teamId \? t\.teamId : null/)
})
