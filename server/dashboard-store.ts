import { createHash, randomBytes, timingSafeEqual } from "node:crypto"
import { Pool } from "pg"

export type DashboardSource = "ui" | "agent"

export type DashboardRecord = {
  id: string
  title: string
  source: DashboardSource
  manageTokenHash: string
  document: string
  createdAt: number
  updatedAt: number
  expiresAt: number | null
}

export type DashboardSummary = {
  id: string
  title: string
  source: DashboardSource
  widgetCount: number
  createdAt: number
  updatedAt: number
  expiresAt: number | null
}

export type DashboardPatch = {
  title: string
  document: string
  updatedAt: number
}

export interface DashboardStore {
  listActive(now: number, limit?: number): Promise<DashboardSummary[]>
  get(id: string): Promise<DashboardRecord | null>
  create(record: DashboardRecord): Promise<void>
  update(id: string, patch: DashboardPatch): Promise<boolean>
  delete(id: string): Promise<boolean>
  purgeExpired(now: number): Promise<number>
}

const DEFAULT_LIMIT = 200

export function generateDashboardId(): string {
  return randomBytes(12).toString("base64url")
}

export function generateManageToken(): string {
  return randomBytes(32).toString("base64url")
}

export function hashManageToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export function verifyManageToken(token: string, hash: string): boolean {
  if (token.length === 0 || token.length > 256) return false
  if (!/^[0-9a-f]{64}$/.test(hash)) return false
  const actual = createHash("sha256").update(token).digest()
  const expected = Buffer.from(hash, "hex")
  return timingSafeEqual(actual, expected)
}

function widgetCount(document: string): number {
  try {
    const parsed = JSON.parse(document) as { widgets?: unknown }
    return Array.isArray(parsed.widgets) ? parsed.widgets.length : 0
  } catch {
    return 0
  }
}

function listLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isInteger(limit) || limit < 1) return DEFAULT_LIMIT
  return Math.min(limit, DEFAULT_LIMIT)
}

function toSummary(record: DashboardRecord): DashboardSummary {
  return {
    id: record.id,
    title: record.title,
    source: record.source,
    widgetCount: widgetCount(record.document),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
  }
}

function isActive(record: DashboardRecord, now: number): boolean {
  return record.expiresAt === null || record.expiresAt > now
}

export function createMemoryDashboardStore(): DashboardStore {
  const rows = new Map<string, DashboardRecord>()
  return {
    async listActive(now, limit) {
      return [...rows.values()]
        .filter((record) => isActive(record, now))
        .sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
        .slice(0, listLimit(limit))
        .map(toSummary)
    },
    async get(id) {
      const record = rows.get(id)
      return record ? { ...record } : null
    },
    async create(record) {
      if (rows.has(record.id)) throw new Error("Dashboard id already exists.")
      rows.set(record.id, { ...record })
    },
    async update(id, patch) {
      const current = rows.get(id)
      if (!current) return false
      rows.set(id, {
        ...current,
        title: patch.title,
        document: patch.document,
        updatedAt: patch.updatedAt,
      })
      return true
    },
    async delete(id) {
      return rows.delete(id)
    },
    async purgeExpired(now) {
      let removed = 0
      for (const [id, record] of rows) {
        if (record.expiresAt !== null && record.expiresAt <= now) {
          rows.delete(id)
          removed += 1
        }
      }
      return removed
    },
  }
}

type StoredRow = {
  id: string
  title: string
  source: string
  manage_token_hash: string
  document: string
  created_at: string | number
  updated_at: string | number
  expires_at: string | number | null
}

type SummaryRow = Omit<StoredRow, "manage_token_hash">

function asNumber(value: string | number): number {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) throw new Error("Invalid dashboard timestamp.")
  return parsed
}

function asSource(value: string): DashboardSource {
  if (value === "ui" || value === "agent") return value
  throw new Error("Invalid dashboard source.")
}

function summaryFromRow(row: SummaryRow): DashboardSummary {
  return {
    id: row.id,
    title: row.title,
    source: asSource(row.source),
    widgetCount: widgetCount(row.document),
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
    expiresAt: row.expires_at === null ? null : asNumber(row.expires_at),
  }
}

function recordFromRow(row: StoredRow): DashboardRecord {
  return {
    id: row.id,
    title: row.title,
    source: asSource(row.source),
    manageTokenHash: row.manage_token_hash,
    document: row.document,
    createdAt: asNumber(row.created_at),
    updatedAt: asNumber(row.updated_at),
    expiresAt: row.expires_at === null ? null : asNumber(row.expires_at),
  }
}

export type PostgresDashboardStore = DashboardStore & { close(): Promise<void> }

export function createPostgresDashboardStore(
  connectionString: string,
): PostgresDashboardStore {
  const pool = new Pool({ connectionString })
  let ready: Promise<void> | null = null
  const ensure = (): Promise<void> => {
    if (ready) return ready
    const pending = (async () => {
      await pool.query(
        `CREATE TABLE IF NOT EXISTS dashboards (
          id text PRIMARY KEY,
          title text NOT NULL,
          source text NOT NULL,
          manage_token_hash text NOT NULL,
          document text NOT NULL,
          created_at bigint NOT NULL,
          updated_at bigint NOT NULL,
          expires_at bigint
        )`,
      )
      await pool.query(
        "CREATE INDEX IF NOT EXISTS dashboards_created_at_idx ON dashboards (created_at DESC)",
      )
      await pool.query(
        `CREATE INDEX IF NOT EXISTS dashboards_expires_at_idx
         ON dashboards (expires_at) WHERE expires_at IS NOT NULL`,
      )
    })()
    ready = pending
    pending.catch(() => {
      if (ready === pending) ready = null
    })
    return pending
  }
  return {
    async listActive(now, limit) {
      await ensure()
      const result = await pool.query<SummaryRow>(
        `SELECT id, title, source, document, created_at, updated_at, expires_at
         FROM dashboards
         WHERE expires_at IS NULL OR expires_at > $1
         ORDER BY created_at DESC, id DESC
         LIMIT $2`,
        [now, listLimit(limit)],
      )
      return result.rows.map(summaryFromRow)
    },
    async get(id) {
      await ensure()
      const result = await pool.query<StoredRow>(
        `SELECT id, title, source, manage_token_hash, document, created_at, updated_at, expires_at
         FROM dashboards WHERE id = $1`,
        [id],
      )
      const row = result.rows[0]
      return row ? recordFromRow(row) : null
    },
    async create(record) {
      await ensure()
      await pool.query(
        `INSERT INTO dashboards (
          id, title, source, manage_token_hash, document, created_at, updated_at, expires_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          record.id,
          record.title,
          record.source,
          record.manageTokenHash,
          record.document,
          record.createdAt,
          record.updatedAt,
          record.expiresAt,
        ],
      )
    },
    async update(id, patch) {
      await ensure()
      const result = await pool.query(
        `UPDATE dashboards
         SET title = $2, document = $3, updated_at = $4
         WHERE id = $1`,
        [id, patch.title, patch.document, patch.updatedAt],
      )
      return (result.rowCount ?? 0) > 0
    },
    async delete(id) {
      await ensure()
      const result = await pool.query("DELETE FROM dashboards WHERE id = $1", [id])
      return (result.rowCount ?? 0) > 0
    },
    async purgeExpired(now) {
      await ensure()
      const result = await pool.query(
        "DELETE FROM dashboards WHERE expires_at IS NOT NULL AND expires_at <= $1",
        [now],
      )
      return result.rowCount ?? 0
    },
    close() {
      return pool.end()
    },
  }
}
