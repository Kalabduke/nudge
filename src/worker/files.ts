// Shared file storage for task attachments. Files are kept in D1 in chunks so
// signed-in devices and team-space members can download the same file.

import { randomToken } from './auth'

export const MAX_FILE_BYTES = 30 * 1024 * 1024
const CHUNK_BYTES = 700_000

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS files (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    space_id TEXT,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    size INTEGER NOT NULL,
    chunks INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    encoding TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS file_chunks (
    file_id TEXT NOT NULL,
    idx INTEGER NOT NULL,
    data TEXT NOT NULL,
    PRIMARY KEY (file_id, idx)
  )`,
]

const ready = new WeakMap<D1Database, Promise<void>>()

export function ensureFilesSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = (async () => {
      for (const sql of SCHEMA) await db.prepare(sql).run()
      // Older databases were made before the encoding column existed.
      try {
        await db.prepare('ALTER TABLE files ADD COLUMN encoding TEXT').run()
      } catch {
        /* column already exists */
      }
    })().catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 0x8000
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step))
  }
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

async function gzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))
    const out = new Uint8Array(await new Response(stream).arrayBuffer())
    return out.length > 0 ? out : null
  } catch {
    return null
  }
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    const stream = new Blob([bytes as unknown as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'))
    return new Uint8Array(await new Response(stream).arrayBuffer())
  } catch {
    return null
  }
}

export type FileMeta = {
  id: string
  ownerId: string
  spaceId: string | null
  name: string
  type: string
  size: number
  chunks: number
  encoding: string | null
}

export async function saveFile(
  db: D1Database,
  ownerId: string,
  spaceId: string | null,
  name: string,
  type: string,
  bytes: Uint8Array,
): Promise<FileMeta> {
  const id = randomToken().slice(0, 16)
  // Compress before storing when it actually saves space. Already-compressed
  // formats (video, photos, zip) stay as they are.
  const packed = bytes.length > 256 ? await gzip(bytes) : null
  const encoding = packed && packed.length < bytes.length ? 'gzip' : null
  const stored = encoding ? packed! : bytes
  const total = Math.max(1, Math.ceil(stored.length / CHUNK_BYTES))
  for (let idx = 0; idx < total; idx++) {
    const chunk = stored.subarray(idx * CHUNK_BYTES, (idx + 1) * CHUNK_BYTES)
    await db
      .prepare('INSERT INTO file_chunks (file_id, idx, data) VALUES (?, ?, ?)')
      .bind(id, idx, toBase64(chunk))
      .run()
  }
  await db
    .prepare('INSERT INTO files (id, owner_id, space_id, name, type, size, chunks, created_at, encoding) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, ownerId, spaceId, name, type, bytes.length, total, Date.now(), encoding)
    .run()
  return { id, ownerId, spaceId, name, type, size: bytes.length, chunks: total, encoding }
}

export async function getFileMeta(db: D1Database, id: string): Promise<FileMeta | null> {
  const row = await db
    .prepare('SELECT id, owner_id, space_id, name, type, size, chunks, encoding FROM files WHERE id = ?')
    .bind(id)
    .first<{ id: string; owner_id: string; space_id: string | null; name: string; type: string; size: number; chunks: number; encoding: string | null }>()
  if (!row) return null
  return {
    id: row.id,
    ownerId: row.owner_id,
    spaceId: row.space_id,
    name: row.name,
    type: row.type,
    size: row.size,
    chunks: row.chunks,
    encoding: row.encoding ?? null,
  }
}

export async function readFileBytes(db: D1Database, id: string, encoding: string | null = null): Promise<Uint8Array | null> {
  const rows = await db
    .prepare('SELECT data FROM file_chunks WHERE file_id = ? ORDER BY idx ASC')
    .bind(id)
    .all<{ data: string }>()
  const list = rows?.results ?? []
  if (!list.length) return null
  const parts = list.map((r) => fromBase64(r.data))
  const size = parts.reduce((n, p) => n + p.length, 0)
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  if (encoding === 'gzip') {
    const unpacked = await gunzip(out)
    if (!unpacked) return null
    return unpacked
  }
  return out
}

export async function deleteFile(db: D1Database, id: string): Promise<void> {
  await db.prepare('DELETE FROM file_chunks WHERE file_id = ?').bind(id).run()
  await db.prepare('DELETE FROM files WHERE id = ?').bind(id).run()
}

export async function deleteSpaceFiles(db: D1Database, spaceId: string): Promise<void> {
  await db.prepare('DELETE FROM file_chunks WHERE file_id IN (SELECT id FROM files WHERE space_id = ?)').bind(spaceId).run()
  await db.prepare('DELETE FROM files WHERE space_id = ?').bind(spaceId).run()
}

export async function deleteUserFiles(db: D1Database, userId: string): Promise<void> {
  await db.prepare('DELETE FROM file_chunks WHERE file_id IN (SELECT id FROM files WHERE owner_id = ?)').bind(userId).run()
  await db.prepare('DELETE FROM files WHERE owner_id = ?').bind(userId).run()
}
