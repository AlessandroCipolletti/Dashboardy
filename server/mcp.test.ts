import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { AGENT_DASHBOARD_TTL_MS, createDashboardService } from "./dashboard-service.js"
import { createMemoryDashboardStore } from "./dashboard-store.js"
import { createMcpHandler } from "./mcp.js"
import { clientAddress, createRateLimiter } from "./rate-limit.js"

const ORIGIN = "https://dash.example"
const PROTOCOL = "2025-11-25"

type JsonRpc = {
  jsonrpc?: string
  id?: number | string | null
  result?: unknown
  error?: { code: number; message: string }
}

type ToolResult = {
  content: { type: string; text: string }[]
  structuredContent?: Record<string, unknown>
  isError?: boolean
}

function harness(limit = 0) {
  const store = createMemoryDashboardStore()
  let now = 1_700_000_000_000
  const rateLimit = createRateLimiter({
    limit,
    windowMs: 60 * 60 * 1000,
    now: () => now,
  })
  const handle = createMcpHandler({
    service: createDashboardService(store, { now: () => now }),
    resolveOrigin: () => ORIGIN,
    checkCreateRateLimit: (request) => rateLimit.check(clientAddress(request)),
  })
  return {
    handle,
    now: () => now,
    setNow(value: number) {
      now = value
    },
  }
}

function rpcHeaders(): Record<string, string> {
  return {
    accept: "application/json, text/event-stream",
    "content-type": "application/json",
    "mcp-protocol-version": PROTOCOL,
  }
}

async function post(
  handle: ReturnType<typeof harness>["handle"],
  body: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: JsonRpc; headers: Headers }> {
  const response = await handle(
    new Request(`${ORIGIN}/mcp`, {
      method: "POST",
      headers: { ...rpcHeaders(), ...headers },
      body: JSON.stringify(body),
    }),
  )
  const json = (await response.json()) as JsonRpc
  return { status: response.status, json, headers: response.headers }
}

async function call(
  handle: ReturnType<typeof harness>["handle"],
  method: string,
  params?: unknown,
  headers?: Record<string, string>,
): Promise<JsonRpc> {
  const { status, json } = await post(
    handle,
    { jsonrpc: "2.0", id: 1, method, params },
    headers,
  )
  assert.equal(status, 200, JSON.stringify(json))
  assert.equal(json.error, undefined)
  return json
}

function toolOf(json: JsonRpc): ToolResult {
  const result = json.result
  assert.ok(result && typeof result === "object")
  return result as ToolResult
}

function toolBody(result: ToolResult): Record<string, unknown> {
  if (result.structuredContent) return result.structuredContent
  return JSON.parse(result.content[0]?.text ?? "{}") as Record<string, unknown>
}

const textWidget = { type: "text", settings: { text: "Hello" } }

describe("mcp", () => {
  it("answers the initialize handshake and lists tools and the schema resource", async () => {
    const { handle } = harness()
    const initialized = await call(handle, "initialize", {
      protocolVersion: PROTOCOL,
      capabilities: {},
      clientInfo: { name: "dashboardy-test", version: "0.0.0" },
    })
    const init = initialized.result as {
      protocolVersion: string
      serverInfo: { name: string; version: string }
      capabilities: { tools?: unknown; resources?: unknown }
    }
    assert.equal(init.protocolVersion, PROTOCOL)
    assert.deepEqual(init.serverInfo, { name: "dashboardy", version: "0.1.0" })
    assert.ok(init.capabilities.tools)
    assert.ok(init.capabilities.resources)

    const notified = await handle(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: rpcHeaders(),
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
    )
    assert.equal(notified.status, 202)

    const tools = await call(handle, "tools/list", {})
    const toolList =
      (
        tools.result as {
          tools: {
            name: string
            annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean }
          }[]
        }
      ).tools ?? []
    const names = toolList.map((tool) => tool.name)
    assert.deepEqual(names.sort(), [
      "create_dashboard",
      "delete_dashboard",
      "get_dashboard",
      "list_widget_types",
      "patch_dashboard",
    ])
    const byName = new Map(toolList.map((tool) => [tool.name, tool]))
    assert.equal(byName.get("list_widget_types")?.annotations?.readOnlyHint, true)
    assert.equal(byName.get("get_dashboard")?.annotations?.readOnlyHint, true)
    assert.equal(byName.get("delete_dashboard")?.annotations?.destructiveHint, true)

    const resources = await call(handle, "resources/list", {})
    const listed = (
      resources.result as { resources: { uri: string; mimeType?: string }[] }
    ).resources
    assert.equal(listed.length, 1)
    assert.equal(listed[0]?.uri, "dashboardy://schema")
    assert.equal(listed[0]?.mimeType, "application/json")

    const read = await call(handle, "resources/read", { uri: "dashboardy://schema" })
    const contents = (read.result as { contents: { mimeType: string; text: string }[] })
      .contents
    assert.equal(contents[0]?.mimeType, "application/json")
    const schema = JSON.parse(contents[0]?.text ?? "{}") as {
      $id: string
      widgets: Record<string, unknown>
    }
    assert.equal(schema.$id, "dashboardy://schema")
    assert.deepEqual(Object.keys(schema.widgets).sort(), [
      "image-gallery",
      "text",
      "video",
    ])
    assert.equal(JSON.stringify(schema).includes("compact"), false)
  })

  it("lists only the agent-visible widgets", async () => {
    const { handle } = harness()
    const response = await call(handle, "tools/call", {
      name: "list_widget_types",
      arguments: {},
    })
    const result = toolOf(response)
    assert.equal(result.isError, undefined)
    const body = toolBody(result)
    const widgets = body.widgets as Record<
      string,
      { semanticSizes: Record<string, unknown>; example: { type: string } }
    >
    assert.deepEqual(Object.keys(widgets).sort(), ["image-gallery", "text", "video"])
    for (const entry of Object.values(widgets)) {
      assert.deepEqual(Object.keys(entry.semanticSizes).sort(), [
        "full",
        "medium",
        "small",
        "wide",
      ])
      assert.ok(entry.example)
    }
    assert.match(result.content[0]?.text ?? "", /text, image-gallery, and video/)
  })

  it("creates, reads, patches, and deletes a dashboard", async () => {
    const { handle, now } = harness()
    const createdResponse = await call(handle, "tools/call", {
      name: "create_dashboard",
      arguments: { title: "Launch", widgets: [textWidget] },
    })
    const createdResult = toolOf(createdResponse)
    const created = toolBody(createdResult) as {
      id: string
      title: string
      publicUrl: string
      editUrl: string
      manageToken: string
      expiresAt: number
      document: { widgets: { id: string; x: number; y: number; w: number; h: number }[] }
    }
    assert.equal(created.title, "Launch")
    assert.equal(created.publicUrl, `${ORIGIN}/app/d/${created.id}`)
    assert.equal(created.editUrl, `${created.publicUrl}?token=${created.manageToken}`)
    assert.equal(created.manageToken.length, 43)
    assert.equal(created.expiresAt, now() + AGENT_DASHBOARD_TTL_MS)
    assert.equal(created.document.widgets.length, 1)
    assert.deepEqual(
      {
        id: created.document.widgets[0]?.id,
        x: created.document.widgets[0]?.x,
        y: created.document.widgets[0]?.y,
        w: created.document.widgets[0]?.w,
        h: created.document.widgets[0]?.h,
      },
      { id: "w-1", x: 0, y: 0, w: 4, h: 2 },
    )
    const summary = createdResult.content[0]?.text ?? ""
    assert.match(summary, /read-only/)
    assert.match(summary, /browser editing/)
    assert.match(summary, /patch_dashboard and delete_dashboard/)
    assert.match(summary, /7 days/)

    const hidden = toolBody(
      toolOf(
        await call(handle, "tools/call", {
          name: "get_dashboard",
          arguments: { id: created.id },
        }),
      ),
    )
    assert.equal(hidden.editable, false)
    assert.equal((hidden.document as { widgets: { id: string }[] }).widgets[0]?.id, "w-1")

    const owned = toolBody(
      toolOf(
        await call(handle, "tools/call", {
          name: "get_dashboard",
          arguments: { id: created.id, manageToken: created.manageToken },
        }),
      ),
    )
    assert.equal(owned.editable, true)
    assert.equal(owned.title, "Launch")

    const patched = toolBody(
      toolOf(
        await call(handle, "tools/call", {
          name: "patch_dashboard",
          arguments: {
            id: created.id,
            manageToken: created.manageToken,
            operations: [{ op: "setTitle", title: "Revised" }],
          },
        }),
      ),
    )
    assert.equal(patched.title, "Revised")
    assert.equal(patched.publicUrl, created.publicUrl)
    assert.equal(patched.expiresAt, created.expiresAt)

    const forbidden = toolOf(
      await call(handle, "tools/call", {
        name: "patch_dashboard",
        arguments: {
          id: created.id,
          manageToken: "not-the-token",
          operations: [{ op: "setTitle", title: "Nope" }],
        },
      }),
    )
    assert.equal(forbidden.isError, true)
    assert.equal(toolBody(forbidden).code, "FORBIDDEN")

    const invalid = toolOf(
      await call(handle, "tools/call", {
        name: "patch_dashboard",
        arguments: {
          id: created.id,
          manageToken: created.manageToken,
          operations: [{ op: "remove", id: "missing" }],
        },
      }),
    )
    assert.equal(invalid.isError, true)
    const invalidBody = toolBody(invalid)
    assert.equal(invalidBody.code, "VALIDATION_ERROR")
    assert.equal(invalidBody.schemaUri, "dashboardy://schema")
    const issues = invalidBody.issues as { path: string }[]
    assert.equal(issues[0]?.path, "operations[0].id")

    const badDelete = toolOf(
      await call(handle, "tools/call", {
        name: "delete_dashboard",
        arguments: { id: created.id, manageToken: "not-the-token" },
      }),
    )
    assert.equal(badDelete.isError, true)
    assert.equal(toolBody(badDelete).code, "FORBIDDEN")

    const removed = toolBody(
      toolOf(
        await call(handle, "tools/call", {
          name: "delete_dashboard",
          arguments: { id: created.id, manageToken: created.manageToken },
        }),
      ),
    )
    assert.deepEqual(removed, { ok: true, id: created.id })

    const missing = toolOf(
      await call(handle, "tools/call", {
        name: "get_dashboard",
        arguments: { id: created.id },
      }),
    )
    assert.equal(missing.isError, true)
    assert.equal(toolBody(missing).code, "NOT_FOUND")
  })

  it("returns RATE_LIMITED when creation exceeds the hourly budget", async () => {
    const { handle } = harness(1)
    const headers = { "x-forwarded-for": "203.0.113.9" }
    const first = await call(
      handle,
      "tools/call",
      { name: "create_dashboard", arguments: { widgets: [textWidget] } },
      headers,
    )
    assert.equal(toolOf(first).isError, undefined)

    const second = toolOf(
      await call(
        handle,
        "tools/call",
        { name: "create_dashboard", arguments: { widgets: [textWidget] } },
        headers,
      ),
    )
    assert.equal(second.isError, true)
    assert.equal(toolBody(second).code, "RATE_LIMITED")
  })

  it("answers CORS preflight and rejects unsupported methods", async () => {
    const { handle } = harness()
    const options = await handle(new Request(`${ORIGIN}/mcp`, { method: "OPTIONS" }))
    assert.equal(options.status, 204)
    assert.equal(options.headers.get("access-control-allow-origin"), "*")
    assert.equal(options.headers.get("access-control-allow-methods"), "POST, OPTIONS")
    assert.equal(
      options.headers.get("access-control-allow-headers"),
      "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version",
    )

    const get = await handle(new Request(`${ORIGIN}/mcp`))
    assert.equal(get.status, 405)
    const body = (await get.json()) as JsonRpc
    assert.equal(body.error?.code, -32000)
    assert.equal(body.error?.message, "Method not allowed.")
    assert.equal(get.headers.get("access-control-allow-origin"), "*")
  })

  it("rejects layout blocks, expired dashboards, and bodies larger than 1 MB", async () => {
    const { handle, now, setNow } = harness()
    const rejected = toolOf(
      await call(handle, "tools/call", {
        name: "create_dashboard",
        arguments: { widgets: [{ type: "compact" }] },
      }),
    )
    assert.equal(rejected.isError, true)
    const rejectedBody = toolBody(rejected)
    assert.equal(rejectedBody.code, "VALIDATION_ERROR")
    assert.equal(rejectedBody.schemaUri, "dashboardy://schema")
    assert.equal((rejectedBody.issues as { path: string }[])[0]?.path, "widgets[0].type")

    const created = toolBody(
      toolOf(
        await call(handle, "tools/call", {
          name: "create_dashboard",
          arguments: { widgets: [textWidget] },
        }),
      ),
    ) as { id: string; manageToken: string }

    setNow(now() + AGENT_DASHBOARD_TTL_MS + 1)
    const expiredGet = toolOf(
      await call(handle, "tools/call", {
        name: "get_dashboard",
        arguments: { id: created.id },
      }),
    )
    assert.equal(expiredGet.isError, true)
    assert.equal(toolBody(expiredGet).code, "DASHBOARD_EXPIRED")

    const expiredPatch = toolOf(
      await call(handle, "tools/call", {
        name: "patch_dashboard",
        arguments: {
          id: created.id,
          manageToken: created.manageToken,
          operations: [{ op: "setTitle", title: "Late" }],
        },
      }),
    )
    assert.equal(expiredPatch.isError, true)
    assert.equal(toolBody(expiredPatch).code, "DASHBOARD_EXPIRED")

    const oversized = await handle(
      new Request(`${ORIGIN}/mcp`, {
        method: "POST",
        headers: rpcHeaders(),
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "create_dashboard",
            arguments: {
              widgets: [{ type: "text", settings: { text: "a".repeat(1_050_000) } }],
            },
          },
        }),
      }),
    )
    assert.equal(oversized.status, 413)
  })
})
