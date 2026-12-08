import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { routeRequest, type RequestHandler } from "./route.js"

function handler(label: string, calls: string[]): RequestHandler {
  return (request) => {
    calls.push(`${label} ${new URL(request.url).pathname}`)
    return Promise.resolve(new Response(label))
  }
}

describe("routeRequest", () => {
  it("sends /api/layout to the layout handler", async () => {
    const calls: string[] = []
    const response = await routeRequest(new Request("http://127.0.0.1/api/layout"), {
      layout: handler("layout", calls),
      files: handler("files", calls),
    })
    assert.equal(await response.text(), "layout")
    assert.deepEqual(calls, ["layout /api/layout"])
  })

  it("sends /api/files to the Filevora handler", async () => {
    const calls: string[] = []
    const response = await routeRequest(
      new Request("http://127.0.0.1/api/files/health"),
      {
        layout: handler("layout", calls),
        files: handler("files", calls),
      },
    )
    assert.equal(await response.text(), "files")
    assert.deepEqual(calls, ["files /api/files/health"])
  })

  it("answers 404 for any other path", async () => {
    const calls: string[] = []
    const response = await routeRequest(new Request("http://127.0.0.1/api/files-extra"), {
      layout: handler("layout", calls),
      files: handler("files", calls),
    })
    assert.equal(response.status, 404)
    assert.equal(await response.text(), "Not found")
    assert.deepEqual(calls, [])
  })
})
