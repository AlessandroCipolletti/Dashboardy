export function relativeTime(at: number, now = Date.now()): string {
  const seconds = Math.round((now - at) / 1000)
  if (seconds < 45) return "Just now"
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 36) return `${hours}h ago`
  const days = Math.round(hours / 24)
  return `${days}d ago`
}

export function expiryLabel(expiresAt: number, now = Date.now()): string {
  const remaining = expiresAt - now
  if (remaining <= 0) return "Expired"
  const totalHours = Math.floor(remaining / 3_600_000)
  const days = Math.floor(totalHours / 24)
  const hours = totalHours % 24
  if (days > 0) return `Expires in ${days}d ${hours}h`
  if (totalHours > 0) return `Expires in ${totalHours}h`
  const minutes = Math.max(1, Math.ceil(remaining / 60_000))
  return `Expires in ${minutes}m`
}
