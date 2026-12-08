import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { handleLayout } from "./layout-http.js"
import { createMemoryLayoutStore } from "./layout-store.js"

const CLIENT = "00000000-0000-4000-8000-000000000000"

function layoutRequest(
  method: string,
  body?: string,
  clientId: string | null = CLIENT,
): Request {
  const headers = new Headers()
  if (clientId !== null) headers.set("X-Client-Id", clientId)
  if (body !== undefined) headers.set("content-type", "application/json")
  return new Request("http://127.0.0.1/api/layout", { method, headers, body })
}

const document = {
  version: 1,
  updatedAt: 20,
  widgets: [{ id: "demo-compact-a", type: "compact", w: 2, h: 2, x: 0, y: 0 }],
}

describe("handleLayout", () => {
  it("rejects a missing client id", async () => {
    const response = await handleLayout(
      layoutRequest("GET", undefined, null),
      createMemoryLayoutStore(),
    )
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: "invalid client" })
  })

  it("returns 404 when the browser has no row", async () => {
    const response = await handleLayout(layoutRequest("GET"), createMemoryLayoutStore())
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { error: "not found" })
  })

  it("stores a document and reads it back", async () => {
    const store = createMemoryLayoutStore()
    const saved = await handleLayout(
      layoutRequest("PUT", JSON.stringify({ document })),
      store,
    )
    assert.equal(saved.status, 200)
    assert.deepEqual(await saved.json(), { ok: true })
    const loaded = await handleLayout(layoutRequest("GET"), store)
    assert.equal(loaded.status, 200)
    assert.deepEqual(await loaded.json(), { document })
  })

  it("rejects a body over 1000000 bytes", async () => {
    const response = await handleLayout(
      layoutRequest("PUT", "x".repeat(1_000_001)),
      createMemoryLayoutStore(),
    )
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: "invalid body" })
    const multibyte = await handleLayout(
      layoutRequest("PUT", "é".repeat(500_001)),
      createMemoryLayoutStore(),
    )
    assert.equal(multibyte.status, 400)
    assert.deepEqual(await multibyte.json(), { error: "invalid body" })
  })

  it("rejects a document the sanitizer refuses", async () => {
    const response = await handleLayout(
      layoutRequest("PUT", JSON.stringify({ document: { version: 2, widgets: [] } })),
      createMemoryLayoutStore(),
    )
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: "invalid document" })
  })

  it("rejects a method other than GET or PUT", async () => {
    const response = await handleLayout(
      layoutRequest("POST", "{}"),
      createMemoryLayoutStore(),
    )
    assert.equal(response.status, 405)
  })
})
