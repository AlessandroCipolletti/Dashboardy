const CLIENT_ID = /^[0-9a-f-]{36}$/

/** Browser identity from `X-Client-Id`. The same value is the Filevora tenant. */
export function readClientId(header: string | null): string | null {
  const id = (header ?? "").trim().toLowerCase()
  if (!CLIENT_ID.test(id)) return null
  return id
}
