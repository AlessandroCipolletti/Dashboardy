const CLIENT_KEY = "dashboardy.clientId"

export function clientId(): string {
  const existing = localStorage.getItem(CLIENT_KEY)
  if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing
  const id = crypto.randomUUID()
  localStorage.setItem(CLIENT_KEY, id)
  return id
}
