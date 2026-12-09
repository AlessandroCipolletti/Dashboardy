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

  it("creates a dashboard in Postgres and reads it back", async () => {
    const created = await fetch(`${origin()}/api/app/dashboards`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Stack",
        widgets: [{ type: "text", settings: { text: "Hi" } }],
      }),
    })
    assert.equal(created.status, 201)
    const body = (await created.json()) as {
      id: string
      manageToken: string
      title: string
    }
    const loaded = await fetch(`${origin()}/api/v1/dashboards/${body.id}`, {
      headers: { authorization: `Bearer ${body.manageToken}` },
    })
    assert.equal(loaded.status, 200)
    const view = (await loaded.json()) as { title: string; editable: boolean }
    assert.equal(view.title, "Stack")
    assert.equal(view.editable, true)
    const missing = await fetch(`${origin()}/api/layout`)
    assert.equal(missing.status, 404)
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

  it("stores an agent dashboard in Postgres and patches it with the manage token", async () => {
    const created = await fetch(`${origin()}/api/v1/dashboards`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Stack",
        widgets: [{ type: "text", settings: { text: "Hi" } }],
      }),
    })
    assert.equal(created.status, 201)
    const body = (await created.json()) as {
      id: string
      manageToken: string
      source: string
      publicUrl: string
    }
    assert.equal(body.source, "agent")
    assert.match(body.publicUrl, /\/app\/d\//)
    const listed = await fetch(`${origin()}/api/v1/dashboards`)
    assert.equal(listed.status, 200)
    const list = (await listed.json()) as { dashboards: { id: string }[] }
    assert.equal(
      list.dashboards.some((item) => item.id === body.id),
      true,
    )
    const loaded = await fetch(`${origin()}/api/v1/dashboards/${body.id}`, {
      headers: { authorization: `Bearer ${body.manageToken}` },
    })
    assert.equal(loaded.status, 200)
    const view = (await loaded.json()) as { editable: boolean; title: string }
    assert.equal(view.editable, true)
    const patched = await fetch(`${origin()}/api/v1/dashboards/${body.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${body.manageToken}`,
      },
      body: JSON.stringify({ operations: [{ op: "setTitle", title: "Stacked" }] }),
    })
    assert.equal(patched.status, 200)
    assert.equal(((await patched.json()) as { title: string }).title, "Stacked")
    const removed = await fetch(`${origin()}/api/v1/dashboards/${body.id}`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${body.manageToken}` },
    })
    assert.equal(removed.status, 200)
    const missing = await fetch(`${origin()}/api/v1/dashboards/${body.id}`)
    assert.equal(missing.status, 404)
  })
})
