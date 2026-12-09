import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { describe, it } from "node:test"
import { createStaticHandler } from "./static.js"

function fixture(): string {
  const root = mkdtempSync(path.join(tmpdir(), "dashboardy-static-"))
  mkdirSync(path.join(root, "assets"))
  writeFileSync(path.join(root, "index.html"), "<!doctype html><title>Dashboardy</title>")
  writeFileSync(path.join(root, "assets", "app.js"), "console.log(1)\n")
  writeFileSync(path.join(root, "..", `secret-${path.basename(root)}.txt`), "secret")
  return root
}

describe("createStaticHandler", () => {
  it("returns null when the production build is missing", async () => {
    const empty = mkdtempSync(path.join(tmpdir(), "dashboardy-empty-"))
    assert.equal(createStaticHandler(empty), null)
  })

  it("serves built files and caches assets", async () => {
    const root = fixture()
    const serve = createStaticHandler(root)
    assert.ok(serve)
    const asset = await serve(new Request("http://127.0.0.1/assets/app.js"))
    assert.ok(asset)
    assert.equal(asset.status, 200)
    assert.equal(await asset.text(), "console.log(1)\n")
    assert.equal(asset.headers.get("content-type"), "text/javascript; charset=utf-8")
    assert.equal(
      asset.headers.get("cache-control"),
      "public, max-age=31536000, immutable",
    )
    assert.equal(asset.headers.get("x-content-type-options"), "nosniff")
  })

  it("falls back to the app shell with no referrer", async () => {
    const root = fixture()
    const serve = createStaticHandler(root)
    assert.ok(serve)
    const page = await serve(new Request("http://127.0.0.1/app/d/abc"))
    assert.ok(page)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Dashboardy/)
    assert.equal(page.headers.get("cache-control"), "no-cache")
    assert.equal(page.headers.get("referrer-policy"), "no-referrer")
    assert.equal(page.headers.get("x-content-type-options"), "nosniff")
    const head = await serve(new Request("http://127.0.0.1/app", { method: "HEAD" }))
    assert.ok(head)
    assert.equal(head.status, 200)
    assert.equal(await head.text(), "")
    assert.equal(head.headers.get("referrer-policy"), "no-referrer")
  })

  it("leaves API, MCP, and discovery paths alone", async () => {
    const root = fixture()
    const serve = createStaticHandler(root)
    assert.ok(serve)
    assert.equal(await serve(new Request("http://127.0.0.1/api/health")), null)
    assert.equal(await serve(new Request("http://127.0.0.1/mcp")), null)
    assert.equal(await serve(new Request("http://127.0.0.1/llms.txt")), null)
  })

  it("rejects paths that climb out of the build directory", async () => {
    const root = fixture()
    const serve = createStaticHandler(root)
    assert.ok(serve)
    const secretName = `secret-${path.basename(root)}.txt`
    const encoded = secretName
      .split("")
      .map((char) => `%${char.charCodeAt(0).toString(16)}`)
      .join("")
    for (const urlPath of [
      `/%2e%2e%2f${encoded}`,
      `/assets/%2e%2e%2f%2e%2e%2f${encoded}`,
    ]) {
      const response = await serve(new Request(`http://127.0.0.1${urlPath}`))
      assert.ok(response)
      assert.equal(response.status, 404)
      assert.equal(await response.text(), "Not found")
    }
  })
})
