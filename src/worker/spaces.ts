// Shared team spaces for Nudge: a named JSON workspace that several signed-in
// users can read or edit, with owner / editor / uploader / viewer roles.

import { randomToken } from './auth'

export type SpaceRole = 'owner' | 'editor' | 'uploader' | 'viewer'
export type MemberRole = 'editor' | 'uploader' | 'viewer'

/** Turn a role sent by a client into a member role, or null when it is unknown. */
export function parseMemberRole(value: unknown): MemberRole | null {
  return value === 'editor' || value === 'uploader' || value === 'viewer' ? value : null
}

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS spaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    revision INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS space_members (
    space_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (space_id, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS space_invites (
    code TEXT PRIMARY KEY,
    space_id TEXT NOT NULL,
    role TEXT NOT NULL,
    created_by TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
]

const ready = new WeakMap<D1Database, Promise<void>>()

export function ensureSpacesSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = (async () => {
      for (const sql of SCHEMA) await db.prepare(sql).run()
    })().catch((error) => {
      ready.delete(db)
      throw error
    })
    ready.set(db, pending)
  }
  return pending
}

export async function memberRole(db: D1Database, spaceId: string, userId: string): Promise<SpaceRole | null> {
  const row = await db
    .prepare('SELECT role FROM space_members WHERE space_id = ? AND user_id = ?')
    .bind(spaceId, userId)
    .first<{ role: string }>()
  if (!row) return null
  return row.role === 'owner' || row.role === 'editor' || row.role === 'uploader' ? row.role : 'viewer'
}

export async function createSpace(
  db: D1Database,
  name: string,
  ownerId: string,
  json: string,
): Promise<{ id: string; name: string; role: SpaceRole; updatedAt: number; revision: number }> {
  const id = randomToken().slice(0, 16)
  const now = Date.now()
  await db
    .prepare('INSERT INTO spaces (id, name, owner_id, json, updated_at, revision, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)')
    .bind(id, name, ownerId, json, now, now)
    .run()
  await db.prepare('INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').bind(id, ownerId, 'owner', now).run()
  return { id, name, role: 'owner', updatedAt: now, revision: 1 }
}

export async function listSpaces(db: D1Database, userId: string) {
  const rows = await db
    .prepare(
      `SELECT s.id, s.name, m.role, s.updated_at, s.revision
       FROM space_members m JOIN spaces s ON s.id = m.space_id
       WHERE m.user_id = ? ORDER BY s.created_at ASC`,
    )
    .bind(userId)
    .all<{ id: string; name: string; role: string; updated_at: number; revision: number }>()
  return (rows?.results ?? []).map((r) => ({ id: r.id, name: r.name, role: r.role, updatedAt: r.updated_at, revision: r.revision }))
}

export async function getSpace(db: D1Database, spaceId: string) {
  return await db
    .prepare('SELECT id, name, owner_id, json, updated_at, revision FROM spaces WHERE id = ?')
    .bind(spaceId)
    .first<{ id: string; name: string; owner_id: string; json: string; updated_at: number; revision: number }>()
}

export async function updateSpace(db: D1Database, spaceId: string, json: string): Promise<{ updatedAt: number; revision: number }> {
  const now = Date.now()
  await db
    .prepare('UPDATE spaces SET json = ?, updated_at = ?, revision = revision + 1 WHERE id = ?')
    .bind(json, now, spaceId)
    .run()
  const row = await db.prepare('SELECT revision FROM spaces WHERE id = ?').bind(spaceId).first<{ revision: number }>()
  return { updatedAt: now, revision: row?.revision ?? 1 }
}

export async function createInvite(db: D1Database, spaceId: string, role: MemberRole, createdBy: string) {
  const code = randomToken().slice(0, 12)
  const expiresAt = Date.now() + INVITE_TTL_MS
  await db
    .prepare('INSERT INTO space_invites (code, space_id, role, created_by, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(code, spaceId, role, createdBy, expiresAt)
    .run()
  return { code, expiresAt }
}

export async function joinByCode(db: D1Database, code: string, userId: string): Promise<{ id: string; name: string; role: SpaceRole; already: boolean } | null> {
  const invite = await db
    .prepare('SELECT space_id, role, expires_at FROM space_invites WHERE code = ?')
    .bind(code)
    .first<{ space_id: string; role: string; expires_at: number }>()
  if (!invite || invite.expires_at <= Date.now()) return null
  const space = await getSpace(db, invite.space_id)
  if (!space) return null
  const existing = await memberRole(db, space.id, userId)
  if (!existing) {
    const role: SpaceRole = parseMemberRole(invite.role) ?? 'viewer'
    await db.prepare('INSERT INTO space_members (space_id, user_id, role, joined_at) VALUES (?, ?, ?, ?)').bind(space.id, userId, role, Date.now()).run()
  }
  return { id: space.id, name: space.name, role: existing ?? (parseMemberRole(invite.role) ?? 'viewer'), already: Boolean(existing) }
}

export async function listMembers(db: D1Database, spaceId: string) {
  const rows = await db
    .prepare(
      `SELECT m.user_id, m.role, m.joined_at, u.name
       FROM space_members m LEFT JOIN users u ON u.id = m.user_id
       WHERE m.space_id = ? ORDER BY m.joined_at ASC`,
    )
    .bind(spaceId)
    .all<{ user_id: string; role: string; joined_at: number; name: string | null }>()
  return (rows?.results ?? []).map((r) => ({ userId: r.user_id, name: r.name ?? 'Member', role: r.role, joinedAt: r.joined_at }))
}

export async function setMemberRole(db: D1Database, spaceId: string, userId: string, role: MemberRole): Promise<boolean> {
  const res = await db
    .prepare("UPDATE space_members SET role = ? WHERE space_id = ? AND user_id = ? AND role != 'owner'")
    .bind(role, spaceId, userId)
    .run()
  return Number(res?.meta?.changes ?? 0) > 0
}

export async function removeMember(db: D1Database, spaceId: string, userId: string): Promise<boolean> {
  const res = await db
    .prepare("DELETE FROM space_members WHERE space_id = ? AND user_id = ? AND role != 'owner'")
    .bind(spaceId, userId)
    .run()
  return Number(res?.meta?.changes ?? 0) > 0
}

export async function deleteSpace(db: D1Database, spaceId: string): Promise<void> {
  await db.prepare('DELETE FROM space_members WHERE space_id = ?').bind(spaceId).run()
  await db.prepare('DELETE FROM space_invites WHERE space_id = ?').bind(spaceId).run()
  await db.prepare('DELETE FROM spaces WHERE id = ?').bind(spaceId).run()
}
