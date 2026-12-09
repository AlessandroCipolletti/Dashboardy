const KEY = "dashboardy.manageTokens"

function read(): Record<string, string> {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {}
    const tokens: Record<string, string> = {}
    for (const [id, token] of Object.entries(parsed)) {
      if (typeof token === "string" && token.length > 0) tokens[id] = token
    }
    return tokens
  } catch {
    return {}
  }
}

function write(tokens: Record<string, string>): void {
  localStorage.setItem(KEY, JSON.stringify(tokens))
}

export function getLocalToken(id: string): string | null {
  return read()[id] ?? null
}

export function hasLocalToken(id: string): boolean {
  return getLocalToken(id) !== null
}

export function setLocalToken(id: string, token: string): void {
  const tokens = read()
  tokens[id] = token
  write(tokens)
}

export function removeLocalToken(id: string): void {
  const tokens = read()
  if (!(id in tokens)) return
  delete tokens[id]
  write(tokens)
}
