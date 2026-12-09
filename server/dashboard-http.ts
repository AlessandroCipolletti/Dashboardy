import { preflight, withCors } from "./cors.js"
import {
  DashboardServiceError,
  resolvePublicOrigin,
  type DashboardService,
} from "./dashboard-service.js"
import { clientAddress, type RateLimiter } from "./rate-limit.js"
import type { ValidationIssue } from "../shared/document.js"

const MAX_BODY_BYTES = 1_000_000
const DASHBOARD_ID = /^[A-Za-z0-9_-]{16}$/

type HandlerDeps = {
  service: DashboardService
  rateLimit: RateLimiter
  env: NodeJS.ProcessEnv
}

function json(body: unknown, status: number, extra?: Record<string, string>): Response {
  const headers = new Headers(extra)
  headers.set("content-type", "application/json; charset=utf-8")
  return new Response(JSON.stringify(body), { status, headers })
}

function errorBody(
  code: string,
  error: string,
  schemaUrl: string,
  issues?: ValidationIssue[],
): { error: string; code: string; issues?: ValidationIssue[]; schemaUrl?: string } {
  const body: {
    error: string
    code: string
    issues?: ValidationIssue[]
    schemaUrl?: string
  } = { error, code }
  if (issues !== undefined) body.issues = issues
  if (code === "VALIDATION_ERROR") body.schemaUrl = schemaUrl
  return body
}

function finish(pathname: string, response: Response): Response {
  if (pathname.startsWith("/api/v1/")) return withCors(response)
  return response
}

function readToken(request: Request, allowQuery: boolean): string | null {
  const authorization = request.headers.get("authorization")
  if (authorization) {
    const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization)
    if (match?.[1]) return match[1]
  }
  const header = request.headers.get("x-manage-token")?.trim()
  if (header) return header
  if (!allowQuery) return null
  const token = new URL(request.url).searchParams.get("token")?.trim()
  return token ? token : null
}

async function readJson(
  request: Request,
): Promise<
  | { ok: true; value: unknown }
  | { ok: false; status: number; code: string; error: string }
> {
  const declared = Number(request.headers.get("content-length") ?? "")
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      error: "The request body is larger than 1 MB.",
    }
  }
  const raw = await request.text()
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES) {
    return {
      ok: false,
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      error: "The request body is larger than 1 MB.",
    }
  }
  try {
    return { ok: true, value: JSON.parse(raw) as unknown }
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      error: "The request body is not JSON.",
    }
  }
}

function dashboardId(pathname: string): string | null | undefined {
  const prefix = "/api/v1/dashboards/"
  if (!pathname.startsWith(prefix)) return undefined
  const rest = pathname.slice(prefix.length)
  if (rest === "" || rest.includes("/")) return null
  try {
    return decodeURIComponent(rest)
  } catch {
    return null
  }
}

function notAllowed(): Response {
  return json({ error: "Method not allowed.", code: "METHOD_NOT_ALLOWED" }, 405)
}

export function createDashboardHandler(deps: HandlerDeps) {
  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    const { pathname } = url
    const origin = resolvePublicOrigin(request, deps.env)
    const schemaUrl = `${origin}/api/v1/schema`
    try {
      if (request.method === "OPTIONS" && pathname.startsWith("/api/v1/"))
        return preflight()
      if (pathname === "/api/health") {
        if (request.method !== "GET") return notAllowed()
        return json({ ok: true }, 200)
      }
      if (pathname === "/api/app/dashboards") {
        return finish(pathname, await createUi(request, deps, origin))
      }
      if (pathname === "/api/v1/dashboards") {
        return finish(pathname, await collection(request, deps, origin, schemaUrl))
      }
      const id = dashboardId(pathname)
      if (id === undefined) {
        return finish(
          pathname,
          json(errorBody("NOT_FOUND", "Dashboard not found.", schemaUrl), 404),
        )
      }
      if (id === null || !DASHBOARD_ID.test(id)) {
        return finish(
          pathname,
          json(errorBody("NOT_FOUND", "Dashboard not found.", schemaUrl), 404),
        )
      }
      return finish(pathname, await one(request, deps, id, origin, schemaUrl))
    } catch (error) {
      if (error instanceof DashboardServiceError) {
        return finish(
          pathname,
          json(
            errorBody(error.code, error.message, schemaUrl, error.issues),
            error.status,
          ),
        )
      }
      return finish(
        pathname,
        json(
          errorBody(
            "INTERNAL_ERROR",
            "The server could not complete the request.",
            schemaUrl,
          ),
          500,
        ),
      )
    }
  }
}

async function createUi(
  request: Request,
  deps: HandlerDeps,
  origin: string,
): Promise<Response> {
  if (request.method !== "POST") return notAllowed()
  const body = await readJson(request)
  if (!body.ok) return json(errorBody(body.code, body.error, ""), body.status)
  const created = await deps.service.createUiDashboard(body.value, origin)
  return json(created, 201)
}

async function collection(
  request: Request,
  deps: HandlerDeps,
  origin: string,
  schemaUrl: string,
): Promise<Response> {
  if (request.method === "GET") {
    return json({ dashboards: await deps.service.listDashboards(origin) }, 200)
  }
  if (request.method !== "POST") return notAllowed()
  const body = await readJson(request)
  if (!body.ok) return json(errorBody(body.code, body.error, schemaUrl), body.status)
  const decision = deps.rateLimit.check(clientAddress(request))
  if (!decision.ok) {
    return json(
      errorBody(
        "RATE_LIMITED",
        "Too many dashboards were created from this address.",
        schemaUrl,
      ),
      429,
      { "retry-after": String(decision.retryAfter) },
    )
  }
  const created = await deps.service.createAgentDashboard(body.value, origin)
  return json(created, 201)
}

async function one(
  request: Request,
  deps: HandlerDeps,
  id: string,
  origin: string,
  schemaUrl: string,
): Promise<Response> {
  if (request.method === "GET") {
    return json(
      await deps.service.getDashboard(id, readToken(request, true), origin),
      200,
    )
  }
  if (request.method === "DELETE") {
    const removed = await deps.service.deleteDashboard(id, readToken(request, false))
    return json({ ok: true, id: removed.id }, 200)
  }
  if (request.method !== "PUT" && request.method !== "PATCH") return notAllowed()
  const body = await readJson(request)
  if (!body.ok) return json(errorBody(body.code, body.error, schemaUrl), body.status)
  const token = readToken(request, false)
  if (request.method === "PUT") {
    return json(await deps.service.replaceDashboard(id, token, body.value, origin), 200)
  }
  const operations =
    typeof body.value === "object" && body.value !== null && !Array.isArray(body.value)
      ? (body.value as { operations?: unknown }).operations
      : undefined
  return json(await deps.service.patchDashboard(id, token, operations, origin), 200)
}
