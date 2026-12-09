import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { validateCreateInput } from "../shared/document.js"
import { dashboardJsonSchema } from "../shared/schema.js"
import { createDashboardHandler } from "./dashboard-http.js"
import {
  AGENT_DASHBOARD_TTL_MS,
  createDashboardService,
  editUrl,
  publicUrl,
  resolvePublicOrigin,
  type CreatedDashboard,
  type DashboardListItem,
  type DashboardView,
} from "./dashboard-service.js"
import {
  createMemoryDashboardStore,
  generateDashboardId,
  generateManageToken,
  hashManageToken,
  verifyManageToken,
  type DashboardPatch,
  type DashboardRecord,
  type DashboardSummary,
} from "./dashboard-store.js"
import { createDiscoveryHandler } from "./discovery.js"
import { createRateLimiter, type RateLimiter } from "./rate-limit.js"

function harness(
  env: NodeJS.ProcessEnv = { PUBLIC_BASE_URL: "https://dash.example" },
  limit = 0,
) {
  const store = createMemoryDashboardStore()
  let now = 1_700_000_000_000
  const rateLimit: RateLimiter = createRateLimiter({
    limit,
    windowMs: 60 * 60 * 1000,
    now: () => now,
  })
  const handle = createDashboardHandler({
    service: createDashboardService(store, { now: () => now }),
    rateLimit,
    env,
  })
  return {
    store,
    handle,
    now: () => now,
    setNow(value: number) {
      now = value
    },
  }
}

function call(
  handle: ReturnType<typeof harness>["handle"],
  method: string,
  path: string,
  options?: {
    body?: unknown
    token?: string
    tokenHeader?: "bearer" | "x-manage-token"
    headers?: Record<string, string>
  },
): Promise<Response> {
  const headers = new Headers(options?.headers)
  if (options?.body !== undefined) headers.set("content-type", "application/json")
  if (options?.token) {
    if (options.tokenHeader === "x-manage-token")
      headers.set("x-manage-token", options.token)
    else headers.set("authorization", `Bearer ${options.token}`)
  }
  const body =
    options?.body === undefined
      ? undefined
      : typeof options.body === "string"
        ? options.body
        : JSON.stringify(options.body)
  return handle(new Request(`https://dash.example${path}`, { method, headers, body }))
}

async function created(response: Response): Promise<CreatedDashboard> {
  assert.equal(response.status, 201)
  return (await response.json()) as CreatedDashboard
}

describe("tokens", () => {
  it("hashes a manage token and compares it in constant time", () => {
    assert.match(generateDashboardId(), /^[A-Za-z0-9_-]{16}$/)
    const token = generateManageToken()
    assert.match(token, /^[A-Za-z0-9_-]{43}$/)
    const hash = hashManageToken(token)
    assert.match(hash, /^[0-9a-f]{64}$/)
    assert.equal(verifyManageToken(token, hash), true)
    assert.equal(verifyManageToken(`${token}x`, hash), false)
    assert.equal(verifyManageToken(token, "ab"), false)
    assert.equal(verifyManageToken("a".repeat(257), hash), false)
  })
})

describe("public origin", () => {
  it("prefers PUBLIC_BASE_URL and otherwise uses the forwarded host", () => {
    const request = new Request("http://127.0.0.1/api/v1/dashboards", {
      headers: { "x-forwarded-proto": "https", "x-forwarded-host": "edge.example" },
    })
    assert.equal(
      resolvePublicOrigin(request, { PUBLIC_BASE_URL: "https://public.example/base/" }),
      "https://public.example/base",
    )
    assert.equal(resolvePublicOrigin(request, {}), "https://edge.example")
    assert.equal(
      resolvePublicOrigin(request, {
        PUBLIC_BASE_URL: "https://user:pass@public.example/base?token=1",
      }),
      "https://edge.example",
    )
    assert.equal(
      resolvePublicOrigin(request, {
        PUBLIC_BASE_URL: "https://public.example/base?x=1",
      }),
      "https://public.example/base",
    )
    const scripted = new Request("http://127.0.0.1/api/v1/dashboards", {
      headers: { "x-forwarded-proto": "javascript", "x-forwarded-host": "edge.example" },
    })
    assert.equal(resolvePublicOrigin(scripted, {}), "http://edge.example")
    const slashed = new Request("http://127.0.0.1/api/v1/dashboards", {
      headers: { "x-forwarded-host": "edge.example/secret" },
    })
    assert.equal(resolvePublicOrigin(slashed, {}), "http://127.0.0.1")
    assert.equal(
      publicUrl("https://public.example/base", "abc"),
      "https://public.example/base/app/d/abc",
    )
    assert.equal(
      editUrl("https://dash.example", "abc", "tok"),
      "https://dash.example/app/d/abc?token=tok",
    )
  })
})

describe("dashboard http", () => {
  it("creates an agent dashboard with a packed layout and a 7-day expiry", async () => {
    const api = harness()
    const response = await call(api.handle, "POST", "/api/v1/dashboards", {
      body: {
        title: "  Launch  ",
        widgets: [
          { type: "text", size: "wide" },
          { type: "text", settings: { text: "Note" } },
        ],
      },
    })
    const body = await created(response)
    assert.equal(response.headers.get("access-control-allow-origin"), "*")
    assert.match(body.id, /^[A-Za-z0-9_-]{16}$/)
    assert.match(body.manageToken, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(body.source, "agent")
    assert.equal(body.title, "Launch")
    assert.equal(body.expiresAt, api.now() + AGENT_DASHBOARD_TTL_MS)
    assert.equal(body.publicUrl, `https://dash.example/app/d/${body.id}`)
    assert.equal(body.editUrl, `${body.publicUrl}?token=${body.manageToken}`)
    assert.deepEqual(
      body.document.widgets.map((widget) => ({
        id: widget.id,
        x: widget.x,
        y: widget.y,
        w: widget.w,
        h: widget.h,
      })),
      [
        { id: "w-1", x: 0, y: 0, w: 6, h: 2 },
        { id: "w-2", x: 6, y: 0, w: 4, h: 2 },
      ],
    )
    const stored = (await api.store.get(body.id)) as DashboardRecord
    assert.equal(stored.manageTokenHash, hashManageToken(body.manageToken))
    assert.equal(verifyManageToken(body.manageToken, stored.manageTokenHash), true)
    assert.equal(stored.document.includes(body.manageToken), false)
  })

  it("creates a UI dashboard that does not expire and can use layout blocks", async () => {
    const api = harness()
    const response = await call(api.handle, "POST", "/api/app/dashboards", {
      body: { widgets: [{ type: "compact" }] },
    })
    const body = await created(response)
    assert.equal(body.source, "ui")
    assert.equal(body.title, "Untitled dashboard")
    assert.equal(body.expiresAt, null)
    assert.equal(body.document.widgets[0]?.type, "compact")
    assert.equal(response.headers.get("access-control-allow-origin"), null)
  })

  it("rejects an agent layout block and points at the schema", async () => {
    const api = harness()
    const response = await call(api.handle, "POST", "/api/v1/dashboards", {
      body: { widgets: [{ type: "compact" }] },
    })
    assert.equal(response.status, 400)
    const body = (await response.json()) as {
      code: string
      schemaUrl: string
      issues: { path: string }[]
    }
    assert.equal(body.code, "VALIDATION_ERROR")
    assert.equal(body.schemaUrl, "https://dash.example/api/v1/schema")
    assert.equal(body.issues[0]?.path, "widgets[0].type")
    assert.deepEqual(await api.store.listActive(api.now()), [])
  })

  it("lists active dashboards newest first without tokens", async () => {
    const api = harness()
    const first = await created(
      await call(api.handle, "POST", "/api/v1/dashboards", {
        body: { title: "Older", widgets: [{ type: "text", settings: { text: "A" } }] },
      }),
    )
    api.setNow(api.now() + 10)
    const second = await created(
      await call(api.handle, "POST", "/api/v1/dashboards", {
        body: {
          title: "Newer",
          widgets: [
            { type: "text", settings: { text: "B" } },
            { type: "video", settings: { url: "https://example.com/clip.mp4" } },
          ],
        },
      }),
    )
    const listed = await call(api.handle, "GET", "/api/v1/dashboards")
    assert.equal(listed.status, 200)
    const body = (await listed.json()) as { dashboards: DashboardListItem[] }
    const summaries: DashboardSummary[] = body.dashboards
    assert.deepEqual(
      body.dashboards.map((item) => item.id),
      [second.id, first.id],
    )
    assert.equal(body.dashboards[0]?.widgetCount, 2)
    assert.equal(body.dashboards[0]?.publicUrl, second.publicUrl)
    assert.equal("manageToken" in (body.dashboards[0] ?? {}), false)
    assert.equal("document" in (summaries[0] ?? {}), false)
    assert.equal(listed.headers.get("access-control-allow-origin"), "*")
  })

  it("is read-only without a token and editable with bearer, header, or query token", async () => {
    const api = harness()
    const dashboard = await created(
      await call(api.handle, "POST", "/api/v1/dashboards", {
        body: { widgets: [{ type: "text", settings: { text: "Hi" } }] },
      }),
    )
    const hidden = (await (
      await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`)
    ).json()) as DashboardView
    assert.equal(hidden.editable, false)
    assert.equal("manageToken" in hidden, false)
    assert.equal("editUrl" in hidden, false)
    const bearer = (await (
      await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`, {
        token: dashboard.manageToken,
      })
    ).json()) as DashboardView
    assert.equal(bearer.editable, true)
    const header = (await (
      await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`, {
        token: dashboard.manageToken,
        tokenHeader: "x-manage-token",
      })
    ).json()) as DashboardView
    assert.equal(header.editable, true)
    const query = (await (
      await call(
        api.handle,
        "GET",
        `/api/v1/dashboards/${dashboard.id}?token=${dashboard.manageToken}`,
      )
    ).json()) as DashboardView
    assert.equal(query.editable, true)
    const wrong = (await (
      await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`, {
        token: `${dashboard.manageToken}no`,
      })
    ).json()) as DashboardView
    assert.equal(wrong.editable, false)
  })

  it("requires the manage token for replace, patch, and delete", async () => {
    const api = harness()
    const dashboard = await created(
      await call(api.handle, "POST", "/api/v1/dashboards", {
        body: { title: "Keep", widgets: [{ type: "text", settings: { text: "Hi" } }] },
      }),
    )
    const missing = await call(api.handle, "PUT", `/api/v1/dashboards/${dashboard.id}`, {
      body: { title: "Changed", widgets: [] },
    })
    assert.equal(missing.status, 401)
    assert.equal(((await missing.json()) as { code: string }).code, "UNAUTHORIZED")
    const forged = await call(api.handle, "PATCH", `/api/v1/dashboards/${dashboard.id}`, {
      token: "not-the-token",
      body: { operations: [{ op: "setTitle", title: "Changed" }] },
    })
    assert.equal(forged.status, 403)
    assert.equal(((await forged.json()) as { code: string }).code, "FORBIDDEN")
    const queryWrite = await call(
      api.handle,
      "PUT",
      `/api/v1/dashboards/${dashboard.id}?token=${dashboard.manageToken}`,
      { body: { title: "Changed", widgets: [] } },
    )
    assert.equal(queryWrite.status, 401)
    api.setNow(api.now() + 25)
    const replaced = await call(api.handle, "PUT", `/api/v1/dashboards/${dashboard.id}`, {
      token: dashboard.manageToken,
      body: { title: "Replaced", widgets: [{ type: "video", settings: { url: "" } }] },
    })
    assert.equal(replaced.status, 200)
    const replacedBody = (await replaced.json()) as DashboardView
    assert.equal(replacedBody.title, "Replaced")
    assert.equal(replacedBody.editable, true)
    assert.equal(replacedBody.expiresAt, dashboard.expiresAt)
    assert.equal(replacedBody.document.updatedAt, api.now())
    assert.equal(replacedBody.document.widgets.length, 1)
    assert.equal("manageToken" in replacedBody, false)
    const patched = await call(
      api.handle,
      "PATCH",
      `/api/v1/dashboards/${dashboard.id}`,
      {
        token: dashboard.manageToken,
        tokenHeader: "x-manage-token",
        body: { operations: [{ op: "setTitle", title: "Patched" }] },
      },
    )
    assert.equal(patched.status, 200)
    assert.equal(((await patched.json()) as DashboardView).title, "Patched")
    const rolled = await call(api.handle, "PATCH", `/api/v1/dashboards/${dashboard.id}`, {
      token: dashboard.manageToken,
      body: {
        operations: [
          { op: "setTitle", title: "Nope" },
          { op: "remove", id: "missing" },
        ],
      },
    })
    assert.equal(rolled.status, 400)
    const still = (await (
      await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`)
    ).json()) as DashboardView
    assert.equal(still.title, "Patched")
    const roundTrip = still
    roundTrip.title = "Round trip"
    const savedAgain = await call(
      api.handle,
      "PUT",
      `/api/v1/dashboards/${dashboard.id}`,
      {
        token: dashboard.manageToken,
        body: roundTrip,
      },
    )
    assert.equal(savedAgain.status, 200)
    const savedBody = (await savedAgain.json()) as DashboardView
    assert.equal(savedBody.title, "Round trip")
    assert.equal(savedBody.document.widgets.length, still.document.widgets.length)
    const unknown = await call(api.handle, "GET", "/api/v1/dashboards/abc")
    assert.equal(unknown.status, 404)
    const denied = await call(api.handle, "DELETE", `/api/v1/dashboards/${dashboard.id}`)
    assert.equal(denied.status, 401)
    const removed = await call(
      api.handle,
      "DELETE",
      `/api/v1/dashboards/${dashboard.id}`,
      {
        token: dashboard.manageToken,
      },
    )
    assert.equal(removed.status, 200)
    assert.deepEqual(await removed.json(), { ok: true, id: dashboard.id })
    const gone = await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`)
    assert.equal(gone.status, 404)
  })

  it("returns 410 once an agent dashboard expires and 404 after purge", async () => {
    const api = harness()
    const dashboard = await created(
      await call(api.handle, "POST", "/api/v1/dashboards", {
        body: { widgets: [{ type: "text" }] },
      }),
    )
    const ui = await created(
      await call(api.handle, "POST", "/api/app/dashboards", { body: { widgets: [] } }),
    )
    api.setNow(dashboard.expiresAt! - 1)
    assert.equal(
      (await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`)).status,
      200,
    )
    api.setNow(dashboard.expiresAt!)
    const expired = await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`)
    assert.equal(expired.status, 410)
    assert.equal(((await expired.json()) as { code: string }).code, "DASHBOARD_EXPIRED")
    const write = await call(api.handle, "PUT", `/api/v1/dashboards/${dashboard.id}`, {
      token: dashboard.manageToken,
      body: { widgets: [] },
    })
    assert.equal(write.status, 410)
    const listed = (await (
      await call(api.handle, "GET", "/api/v1/dashboards")
    ).json()) as { dashboards: DashboardListItem[] }
    assert.deepEqual(
      listed.dashboards.map((item) => item.id),
      [ui.id],
    )
    const patch: DashboardPatch = { title: "Ignored", document: "{}", updatedAt: 1 }
    assert.equal(await api.store.update("missing", patch), false)
    assert.equal(await api.store.purgeExpired(api.now()), 1)
    assert.equal(
      (await call(api.handle, "GET", `/api/v1/dashboards/${dashboard.id}`)).status,
      404,
    )
    assert.equal(
      (await call(api.handle, "GET", `/api/v1/dashboards/${ui.id}`)).status,
      200,
    )
  })

  it("rate limits agent creates per address and leaves UI creates open", async () => {
    const api = harness({ PUBLIC_BASE_URL: "https://dash.example" }, 1)
    const headers = { "x-forwarded-for": "203.0.113.4, 10.0.0.8" }
    const typo = await call(api.handle, "POST", "/api/v1/dashboards", {
      headers,
      body: "{",
    })
    assert.equal(typo.status, 400)
    const first = await call(api.handle, "POST", "/api/v1/dashboards", {
      headers,
      body: { widgets: [] },
    })
    assert.equal(first.status, 201)
    const limited = await call(api.handle, "POST", "/api/v1/dashboards", {
      headers,
      body: { widgets: [] },
    })
    assert.equal(limited.status, 429)
    assert.equal(limited.headers.get("retry-after"), "3600")
    assert.equal(((await limited.json()) as { code: string }).code, "RATE_LIMITED")
    assert.equal(limited.headers.get("access-control-allow-origin"), "*")
    const other = await call(api.handle, "POST", "/api/v1/dashboards", {
      headers: { "x-forwarded-for": "198.51.100.20" },
      body: { widgets: [] },
    })
    assert.equal(other.status, 201)
    const ui = await call(api.handle, "POST", "/api/app/dashboards", {
      headers,
      body: { widgets: [] },
    })
    assert.equal(ui.status, 201)
  })

  it("rejects a body that is not JSON or is larger than 1 MB", async () => {
    const api = harness()
    const invalid = await call(api.handle, "POST", "/api/v1/dashboards", { body: "{" })
    assert.equal(invalid.status, 400)
    assert.equal(((await invalid.json()) as { code: string }).code, "INVALID_JSON")
    const huge = await call(api.handle, "POST", "/api/v1/dashboards", {
      body: "x".repeat(1_000_001),
    })
    assert.equal(huge.status, 413)
    assert.equal(((await huge.json()) as { code: string }).code, "PAYLOAD_TOO_LARGE")
  })

  it("answers health, schema, llms.txt, and CORS preflight", async () => {
    const api = harness()
    const health = await call(api.handle, "GET", "/api/health")
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { ok: true })
    const discovery = createDiscoveryHandler({ PUBLIC_BASE_URL: "https://dash.example" })
    const schemaResponse = await discovery(
      new Request("https://dash.example/api/v1/schema"),
    )
    assert.equal(schemaResponse.status, 200)
    assert.equal(schemaResponse.headers.get("cache-control"), "public, max-age=300")
    assert.equal(schemaResponse.headers.get("access-control-allow-origin"), "*")
    const schema = (await schemaResponse.json()) as ReturnType<typeof dashboardJsonSchema>
    assert.deepEqual(Object.keys(schema.widgets), ["text", "image-gallery", "video"])
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema")
    assert.equal(JSON.stringify(schema).includes('"compact"'), false)
    assert.equal(
      validateCreateInput(
        { widgets: Object.values(schema.widgets).map((widget) => widget.example) },
        "agent",
      ).ok,
      true,
    )
    const guide = await discovery(new Request("https://dash.example/llms.txt"))
    assert.equal(guide.status, 200)
    assert.match(guide.headers.get("content-type") ?? "", /^text\/plain/)
    const text = await guide.text()
    assert.match(text, /https:\/\/dash\.example\/mcp/)
    assert.match(text, /7 days/)
    assert.match(text, /https:\/\/example\.com\/photo\.jpg/)
    assert.match(text, /"op": "reorder"/)
    assert.match(text, /publicUrl/)
    assert.match(text, /editUrl/)
    assert.match(text, /manageToken/)
    const preflight = await call(api.handle, "OPTIONS", "/api/v1/dashboards")
    assert.equal(preflight.status, 204)
    assert.match(preflight.headers.get("access-control-allow-methods") ?? "", /PATCH/)
    assert.match(
      preflight.headers.get("access-control-allow-headers") ?? "",
      /X-Manage-Token/,
    )
    assert.match(
      preflight.headers.get("access-control-allow-headers") ?? "",
      /Mcp-Session-Id/,
    )
    const mcp = await discovery(
      new Request("https://dash.example/mcp", { method: "OPTIONS" }),
    )
    assert.equal(mcp.status, 204)
  })
})
