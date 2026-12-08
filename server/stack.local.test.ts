import assert from "node:assert/strict"
import { after, before, describe, it } from "node:test"
import { samplePng } from "filevora/testing"
import { startApi, type RunningApi } from "./index.js"

const CLIENT = "11111111-1111-4111-8111-111111111111"

function stackEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    FILES_ENV: "test",
    FILES_PROCESSING_MODE: "sync",
    FILEVORA_AUTO_MIGRATE: "false",
    FILEVORA_DESCRIBE_ASSETS: "false",
    FILES_WORKER_AUTOSPAWN: "false",
  }
}

describe("local stack", { concurrency: 1 }, () => {
  let api: RunningApi | undefined

  before(async () => {
    api = await startApi({ env: stackEnv(), port: 0 })
  })

  after(async () => {
    await api?.close()
  })

  function origin(): string {
    if (!api) throw new Error("The API is not listening.")
    return `http://127.0.0.1:${api.port}`
  }

  it("writes a layout row in Postgres and reads it back", async () => {
    const document = {
      version: 1,
      updatedAt: 30,
      widgets: [{ id: "demo-compact-a", type: "compact", w: 2, h: 2, x: 0, y: 0 }],
    }
    const headers = { "content-type": "application/json", "x-client-id": CLIENT }
    const missing = await fetch(`${origin()}/api/layout`, {
      headers: { "x-client-id": "22222222-2222-4222-8222-222222222222" },
    })
    assert.equal(missing.status, 404)
    const saved = await fetch(`${origin()}/api/layout`, {
      method: "PUT",
      headers,
      body: JSON.stringify({ document }),
    })
    assert.equal(saved.status, 200)
    const loaded = await fetch(`${origin()}/api/layout`, {
      headers: { "x-client-id": CLIENT },
    })
    assert.equal(loaded.status, 200)
    assert.deepEqual(await loaded.json(), { document })
  })

  it("rejects a Filevora route without X-Client-Id", async () => {
    const response = await fetch(`${origin()}/api/files/files`)
    assert.equal(response.status, 401)
  })

  it("uploads a PNG and serves the optimized public image", async () => {
    const png = samplePng()
    const created = await fetch(`${origin()}/api/files/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-client-id": CLIENT },
      body: JSON.stringify({
        filename: "dot.png",
        mimeType: "image/png",
        bytes: png.byteLength,
        preset: "web-optimized",
        visibility: "public",
      }),
    })
    assert.equal(created.status, 201)
    const session = (await created.json()) as {
      id: string
      assetId: string
      partCount: number
      partUrls: Record<string, string>
    }
    assert.equal(session.partCount, 1)
    const uploaded = await fetch(
      `${origin()}/api/files/sessions/${encodeURIComponent(session.id)}/parts/1`,
      {
        method: "PUT",
        headers: { "x-client-id": CLIENT },
        body: new Blob([Buffer.from(png)]),
      },
    )
    const uploadedBody = (await uploaded.json()) as { etag?: string }
    const etag = uploaded.headers.get("etag") ?? uploadedBody.etag
    if (!uploaded.ok || etag === undefined || etag === "") {
      throw new Error("The upload part did not return an ETag.")
    }
    const completed = await fetch(
      `${origin()}/api/files/sessions/${encodeURIComponent(session.id)}/complete`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-client-id": CLIENT },
        body: JSON.stringify({ parts: [{ partNumber: 1, etag }] }),
      },
    )
    assert.equal(completed.status, 200)
    const body = (await completed.json()) as { file?: { id?: string }; id?: string }
    const assetId = body.file?.id ?? body.id ?? session.assetId
    const image = await fetch(
      `${origin()}/api/files/public/${encodeURIComponent(assetId)}/optimized`,
    )
    assert.equal(image.status, 200)
    assert.match(image.headers.get("content-type") ?? "", /^image\//)
    const bytes = new Uint8Array(await image.arrayBuffer())
    assert.ok(bytes.byteLength > 0)
  })

  it("answers /api/files/health with a status under 500", async () => {
    const response = await fetch(`${origin()}/api/files/health`)
    assert.ok(response.status < 500)
  })
})
