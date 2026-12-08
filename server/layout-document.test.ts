import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { sanitizeDocument } from "./layout-document.js"

const CLIENT_WIDGET = {
  id: "demo-compact-a",
  type: "compact",
  w: 2,
  h: 2,
  x: 0,
  y: 0,
}

function document(widgets: unknown[], updatedAt: unknown = 10): unknown {
  return { version: 1, updatedAt, widgets }
}

describe("sanitizeDocument", () => {
  it("keeps an allowed widget and defaults a missing position to -1", () => {
    const sanitized = sanitizeDocument(
      document([{ id: "demo-wide-a", type: "wide", w: 4, h: 2 }]),
    )
    assert.deepEqual(sanitized, {
      version: 1,
      updatedAt: 10,
      widgets: [{ id: "demo-wide-a", type: "wide", w: 4, h: 2, x: -1, y: -1 }],
    })
  })

  it("rejects an unknown widget type and a bad version", () => {
    assert.equal(sanitizeDocument(document([{ ...CLIENT_WIDGET, type: "nope" }])), null)
    assert.equal(sanitizeDocument({ version: 2, updatedAt: 1, widgets: [] }), null)
    assert.equal(sanitizeDocument(document([CLIENT_WIDGET], "soon")), null)
  })

  it("keeps a gallery slide id and clamps the index", () => {
    const sanitized = sanitizeDocument(
      document([
        {
          id: "gallery-a",
          type: "image-gallery",
          w: 4,
          h: 3,
          x: 0,
          y: 0,
          settings: {
            slides: [{ assetId: "file_abc" }],
            index: 4,
            slideshow: true,
            duration: 10,
          },
        },
      ]),
    )
    assert.deepEqual(sanitized?.widgets[0]?.settings, {
      slides: [{ assetId: "file_abc" }],
      index: 0,
      slideshow: true,
      duration: 10,
    })
  })

  it("rejects a gallery asset id that is not a Filevora id", () => {
    const sanitized = sanitizeDocument(
      document([
        {
          id: "gallery-a",
          type: "image-gallery",
          w: 4,
          h: 3,
          x: 0,
          y: 0,
          settings: {
            slides: [{ assetId: "../secret" }],
            index: 0,
            slideshow: false,
            duration: 5,
          },
        },
      ]),
    )
    assert.equal(sanitized, null)
  })

  it("trims a video URL and rejects one longer than 2048 bytes", () => {
    const kept = sanitizeDocument(
      document([
        {
          id: "video-a",
          type: "video",
          w: 4,
          h: 3,
          x: 1,
          y: 1,
          settings: { url: "  https://example.com/watch  " },
        },
      ]),
    )
    assert.deepEqual(kept?.widgets[0]?.settings, { url: "https://example.com/watch" })
    const missingUrl = sanitizeDocument(
      document([{ id: "video-a", type: "video", w: 4, h: 3, x: 1, y: 1, settings: {} }]),
    )
    assert.deepEqual(missingUrl?.widgets[0]?.settings, { url: "" })
    const rejected = sanitizeDocument(
      document([
        {
          id: "video-a",
          type: "video",
          w: 4,
          h: 3,
          x: 1,
          y: 1,
          settings: { url: "a".repeat(2049) },
        },
      ]),
    )
    assert.equal(rejected, null)
    const wide = sanitizeDocument(
      document([
        {
          id: "video-a",
          type: "video",
          w: 4,
          h: 3,
          x: 1,
          y: 1,
          settings: { url: "é".repeat(1025) },
        },
      ]),
    )
    assert.equal(wide, null)
  })

  it("rejects a widget that is too large", () => {
    assert.equal(sanitizeDocument(document([{ ...CLIENT_WIDGET, w: 81 }])), null)
  })
})
