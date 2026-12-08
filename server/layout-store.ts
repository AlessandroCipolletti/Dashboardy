import { Pool } from "pg"

export interface LayoutStore {
  get(clientId: string): Promise<string | null>
  put(clientId: string, document: string, updatedAt: number): Promise<void>
}

export function createMemoryLayoutStore(): LayoutStore {
  const rows = new Map<string, string>()
  return {
    async get(clientId) {
      return rows.get(clientId) ?? null
    },
    async put(clientId, document) {
      rows.set(clientId, document)
    },
  }
}

export type PostgresLayoutStore = LayoutStore & { close(): Promise<void> }

export function createPostgresLayoutStore(connectionString: string): PostgresLayoutStore {
  const pool = new Pool({ connectionString })
  let ready: Promise<void> | null = null
  const ensure = (): Promise<void> => {
    if (ready) return ready
    const pending = pool
      .query(
        `CREATE TABLE IF NOT EXISTS layouts (
          client_id text PRIMARY KEY,
          document text NOT NULL,
          updated_at bigint NOT NULL
        )`,
      )
      .then(() => undefined)
    ready = pending
    pending.catch(() => {
      if (ready === pending) ready = null
    })
    return pending
  }
  return {
    async get(clientId) {
      await ensure()
      const result = await pool.query<{ document: string }>(
        "SELECT document FROM layouts WHERE client_id = $1",
        [clientId],
      )
      const document = result.rows[0]?.document
      return typeof document === "string" ? document : null
    },
    async put(clientId, document, updatedAt) {
      await ensure()
      await pool.query(
        `INSERT INTO layouts (client_id, document, updated_at)
         VALUES ($1, $2, $3)
         ON CONFLICT (client_id) DO UPDATE
         SET document = EXCLUDED.document, updated_at = EXCLUDED.updated_at`,
        [clientId, document, updatedAt],
      )
    },
    close() {
      return pool.end()
    },
  }
}
