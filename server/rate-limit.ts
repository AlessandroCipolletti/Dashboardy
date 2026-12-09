export type RateLimitDecision = { ok: true } | { ok: false; retryAfter: number }

export type RateLimiter = {
  check(key: string): RateLimitDecision
}

const HOUR_MS = 60 * 60 * 1000

export function clientAddress(request: Request): string {
  const hop = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? ""
  if (hop !== "" && hop.length <= 128 && !/[\s/?#\\]/.test(hop)) return hop
  return "local"
}

export function createRateLimiter(options: {
  limit: number
  windowMs: number
  now?: () => number
}): RateLimiter {
  if (!Number.isFinite(options.limit) || options.limit <= 0) {
    return { check: () => ({ ok: true }) }
  }
  const hits = new Map<string, number[]>()
  return {
    check(key) {
      const now = options.now?.() ?? Date.now()
      const recent = (hits.get(key) ?? []).filter((at) => now - at < options.windowMs)
      if (recent.length >= options.limit) {
        const oldest = recent[0] ?? now
        const retryAfter = Math.max(
          1,
          Math.ceil((oldest + options.windowMs - now) / 1000),
        )
        hits.set(key, recent)
        return { ok: false, retryAfter }
      }
      recent.push(now)
      hits.set(key, recent)
      if (hits.size > 5_000) {
        for (const [stored, times] of hits) {
          if (times.every((at) => now - at >= options.windowMs)) hits.delete(stored)
        }
      }
      return { ok: true }
    },
  }
}

export function createCreateRateLimiter(
  env: NodeJS.ProcessEnv,
  now?: () => number,
): RateLimiter {
  const raw = env.RATE_LIMIT_CREATE_PER_HOUR
  const parsed = raw === undefined || raw.trim() === "" ? 30 : Number(raw)
  const limit = Number.isFinite(parsed) ? parsed : 30
  return createRateLimiter({ limit, windowMs: HOUR_MS, now })
}
