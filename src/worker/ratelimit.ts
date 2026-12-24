// Fixed-window rate limits, kept in D1 so every edge instance agrees.
// Each key has a counter and a reset time. Old windows restart on the next hit.

export type LimitResult = { ok: boolean; remaining: number; retryAfter: number }

async function ensureTable(db: D1Database) {
  await db
    .prepare('CREATE TABLE IF NOT EXISTS rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL)')
    .run()
}

/** Count one hit for `key`. Returns ok=false when the window is full. */
export async function rateLimit(db: D1Database, key: string, max: number, windowMs: number): Promise<LimitResult> {
  await ensureTable(db)
  const now = Date.now()
  const row = await db.prepare('SELECT count, reset_at FROM rate_limits WHERE key = ?').bind(key).first<{ count: number; reset_at: number }>()
  if (!row || row.reset_at <= now) {
    await db
      .prepare('INSERT INTO rate_limits (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at')
      .bind(key, now + windowMs)
      .run()
    return { ok: true, remaining: max - 1, retryAfter: 0 }
  }
  if (row.count >= max) {
    return { ok: false, remaining: 0, retryAfter: Math.max(1, Math.ceil((row.reset_at - now) / 1000)) }
  }
  await db.prepare('UPDATE rate_limits SET count = count + 1 WHERE key = ?').bind(key).run()
  return { ok: true, remaining: max - row.count - 1, retryAfter: 0 }
}

/** Two windows for the AI proxy: a short burst limit and a daily cap. */
export async function aiRateLimit(db: D1Database, userId: string): Promise<LimitResult> {
  const hour = await rateLimit(db, `ai:hour:${userId}`, 30, 60 * 60 * 1000)
  if (!hour.ok) return hour
  return rateLimit(db, `ai:day:${userId}`, 200, 24 * 60 * 60 * 1000)
}

/** MCP clients get a generous per-minute limit, keyed by token hash. */
export async function mcpRateLimit(db: D1Database, tokenHash: string): Promise<LimitResult> {
  return rateLimit(db, `mcp:min:${tokenHash.slice(0, 24)}`, 120, 60 * 1000)
}
