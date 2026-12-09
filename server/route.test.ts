import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { routeRequest, type RequestHandler } from "./route.js"

function handler(label: string, calls: string[]): RequestHandler {
  return (request) => {
    calls.push(`${label} ${request.method} ${new URL(request.url).pathname}`)
    return Promise.resolve(new Response(label))
  }
}

function handlers(calls: string[]) {
  return {
    files: handler("files", calls),
    dashboards: handler("dashboards", calls),
    discovery: handler("discovery", calls),
    mcp: handler("mcp", calls),
    static: null,
  }
}

describe("routeRequest", () => {
  it("sends /api/files to the Filevora handler", async () => {
    const calls: string[] = []
    const response = await routeRequest(
      new Request("http://127.0.0.1/api/files/health"),
      handlers(calls),
    )
    assert.equal(await response.text(), "files")
    assert.deepEqual(calls, ["files GET /api/files/health"])
  })

  it("sends dashboard and discovery paths to their handlers", async () => {
    const calls: string[] = []
    const routes = [
      ["GET", "/api/health", "dashboards"],
      ["GET", "/api/v1/dashboards", "dashboards"],
      ["GET", "/api/v1/dashboards/abc", "dashboards"],
      ["POST", "/api/app/dashboards", "dashboards"],
      ["GET", "/api/v1/schema", "discovery"],
      ["GET", "/llms.txt", "discovery"],
      ["OPTIONS", "/mcp", "mcp"],
      ["POST", "/mcp", "mcp"],
      ["GET", "/mcp", "mcp"],
    ] as const
    for (const [method, path, label] of routes) {
      const response = await routeRequest(
        new Request(`http://127.0.0.1${path}`, { method }),
        handlers(calls),
      )
      assert.equal(await response.text(), label)
    }
    assert.deepEqual(
      calls,
      routes.map(([method, path, label]) => `${label} ${method} ${path}`),
    )
  })

  it("answers 404 for any other path", async () => {
    const calls: string[] = []
    const response = await routeRequest(
      new Request("http://127.0.0.1/api/files-extra"),
      handlers(calls),
    )
    assert.equal(response.status, 404)
    assert.equal(await response.text(), "Not found")
    const nested = await routeRequest(
      new Request("http://127.0.0.1/mcp/extra"),
      handlers(calls),
    )
    assert.equal(nested.status, 404)
    const layout = await routeRequest(
      new Request("http://127.0.0.1/api/layout"),
      handlers(calls),
    )
    assert.equal(layout.status, 404)
    assert.deepEqual(calls, [])
  })

  it("sends the site paths to the static handler", async () => {
    const calls: string[] = []
    const response = await routeRequest(new Request("http://127.0.0.1/app/d/abc"), {
      ...handlers(calls),
      static: (request) => {
        calls.push(`static ${new URL(request.url).pathname}`)
        return Promise.resolve(new Response("page"))
      },
    })
    assert.equal(await response.text(), "page")
    assert.deepEqual(calls, ["static /app/d/abc"])
  })
})
