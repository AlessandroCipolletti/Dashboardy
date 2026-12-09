import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { expiryLabel, relativeTime } from "./pages/time"
import { parseRoute, resolveAppPath, stripBase } from "./router"

describe("parseRoute", () => {
  it("maps the workspace, a dashboard, and unknown paths", () => {
    assert.deepEqual(parseRoute("/", ""), { page: "landing" })
    assert.deepEqual(parseRoute("/app", ""), { page: "workspace" })
    assert.deepEqual(parseRoute("/app/", ""), { page: "workspace" })
    assert.deepEqual(parseRoute("/app/d/abcdefghijklmnop", "?token=secret"), {
      page: "dashboard",
      id: "abcdefghijklmnop",
      urlToken: "secret",
    })
    assert.deepEqual(parseRoute("/app/d/abcdefghijklmnop", ""), {
      page: "dashboard",
      id: "abcdefghijklmnop",
      urlToken: null,
    })
    assert.deepEqual(parseRoute("/app/d/abcdefghijklmnop", "?token="), {
      page: "dashboard",
      id: "abcdefghijklmnop",
      urlToken: null,
    })
    assert.deepEqual(parseRoute("/missing", ""), { page: "not-found" })
    assert.deepEqual(parseRoute("/app/d", ""), { page: "not-found" })
    assert.deepEqual(parseRoute("/app/d/%ZZ", ""), { page: "not-found" })
  })

  it("keeps the app path rooted when the Vite base is the origin", () => {
    assert.equal(stripBase("/app/d/abcdefghijklmnop"), "/app/d/abcdefghijklmnop")
    assert.equal(resolveAppPath("/app"), "/app")
  })
})

describe("time labels", () => {
  it("formats relative timestamps and expiry countdowns", () => {
    const now = 1_700_000_000_000
    assert.equal(relativeTime(now - 10_000, now), "Just now")
    assert.equal(relativeTime(now - 5 * 60_000, now), "5m ago")
    assert.equal(relativeTime(now - 3 * 3_600_000, now), "3h ago")
    assert.equal(relativeTime(now - 48 * 3_600_000, now), "2d ago")

    assert.equal(expiryLabel(now - 1, now), "Expired")
    assert.equal(expiryLabel(now + 15 * 60_000, now), "Expires in 15m")
    assert.equal(expiryLabel(now + 5 * 3_600_000, now), "Expires in 5h")
    assert.equal(expiryLabel(now + (6 * 24 + 12) * 3_600_000, now), "Expires in 6d 12h")
  })
})
