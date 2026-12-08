const POSTGRES_PROTOCOLS = new Set(["postgresql:", "postgres:"])

/** The one database URL. Filevora and the layout table both use it. */
export function postgresUrl(env: NodeJS.ProcessEnv): string {
  const url = (env.FILEVORA_DATABASE_URL || env.DATABASE_URL || "").trim()
  if (url === "") {
    throw new Error("DATABASE_URL or FILEVORA_DATABASE_URL is required.")
  }
  let protocol = ""
  try {
    protocol = new URL(url).protocol
  } catch {
    throw new Error("Database URL must be a postgresql:// URL.")
  }
  if (!POSTGRES_PROTOCOLS.has(protocol)) {
    throw new Error("Database URL must use the postgresql scheme.")
  }
  return url
}
