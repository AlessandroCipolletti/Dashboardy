import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  isWidgetTypeId,
  widgetTypeIds,
  type SemanticSize,
} from "../src/widgets/catalog.js"
import { isGallerySettings } from "../src/widgets/image-gallery/settings.js"
import { seedDocument } from "../src/model/document.js"
import { isTextSettings as isTextSettingsFromWidget } from "../src/widgets/text/settings.js"
import { isVideoSettings as isVideoSettingsFromWidget } from "../src/widgets/video/settings.js"
import {
  MAX_GALLERY_SLIDES,
  MAX_TITLE_LENGTH,
  MAX_WIDGETS,
  isDocument,
  isGallerySettings as isSharedGallerySettings,
  isGallerySlide,
  isSafeHttpUrl,
  isTextSettings,
  isVideoSettings,
  sanitizeDocument,
  validateCreateInput,
  validateDocument,
  type AgentWidgetInput,
  type CreateDashboardInput,
  type ValidateMode,
  type ValidationIssue,
} from "./document.js"

describe("shared limits", () => {
  it("publishes the limits and type guards the editor re-exports", () => {
    const mode: ValidateMode = "agent"
    const issue: ValidationIssue = { path: "title", message: "too long" }
    const widget: AgentWidgetInput = { type: "text", size: "wide" }
    const input: CreateDashboardInput = { title: "Board", widgets: [widget] }
    const size: SemanticSize = "wide"
    assert.equal(mode, "agent")
    assert.equal(issue.path, "title")
    assert.equal(input.widgets[0]?.type, "text")
    assert.equal(size, "wide")
    assert.equal(MAX_TITLE_LENGTH, 120)
    assert.equal(MAX_WIDGETS, 60)
    assert.equal(MAX_GALLERY_SLIDES, 50)
    assert.equal(isTextSettings({ text: "Hi" }), true)
    assert.equal(isTextSettingsFromWidget({ text: "Hi" }), true)
    assert.equal(isGallerySlide({ assetId: "file_abc" }), true)
    assert.equal(isGallerySlide({ url: "javascript:alert(1)" }), false)
    assert.equal(
      isGallerySettings({ slides: [], index: 0, slideshow: false, duration: 5 }),
      true,
    )
    assert.equal(isSharedGallerySettings({ slides: [] }), false)
    assert.equal(isVideoSettings({ url: "https://example.com/watch" }), true)
    assert.equal(isVideoSettingsFromWidget({ url: " https://example.com" }), false)
    assert.equal(isWidgetTypeId("text"), true)
    assert.equal(isWidgetTypeId("missing"), false)
    assert.ok(widgetTypeIds.includes("text"))
    assert.equal(widgetTypeIds.includes("compact"), true)
  })
})

describe("isSafeHttpUrl", () => {
  it("allows http and https and rejects other schemes", () => {
    assert.equal(isSafeHttpUrl("https://example.com/a.png"), true)
    assert.equal(isSafeHttpUrl("http://example.com/a.png"), true)
    assert.equal(isSafeHttpUrl("javascript:alert(1)"), false)
    assert.equal(isSafeHttpUrl("data:text/html,hi"), false)
    assert.equal(isSafeHttpUrl("file:///etc/passwd"), false)
    assert.equal(isSafeHttpUrl(" https://example.com"), false)
    assert.equal(isSafeHttpUrl("http:foo"), false)
    assert.equal(isSafeHttpUrl("https://user:pass@example.com/a.png"), false)
  })
})

describe("validateCreateInput", () => {
  it("accepts agent content widgets and fills defaults", () => {
    const result = validateCreateInput(
      {
        widgets: [
          { type: "text", size: "wide", settings: { text: "Hi" } },
          {
            type: "image-gallery",
            settings: { slides: [{ url: "https://example.com/a.png" }] },
          },
          { type: "video" },
        ],
      },
      "agent",
    )
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.value.title, "Untitled dashboard")
    assert.equal(result.value.widgets[0]?.size, "wide")
    assert.deepEqual(result.value.widgets[0]?.settings, { text: "Hi" })
    assert.deepEqual(result.value.widgets[1]?.settings, {
      slides: [{ url: "https://example.com/a.png" }],
      index: 0,
      slideshow: false,
      duration: 5,
    })
    assert.deepEqual(result.value.widgets[2]?.settings, { url: "" })
  })

  it("rejects layout blocks, unsafe urls, and oversized text for agents", () => {
    const hidden = validateCreateInput({ widgets: [{ type: "compact" }] }, "agent")
    assert.equal(hidden.ok, false)
    if (!hidden.ok) {
      assert.equal(hidden.issues[0]?.path, "widgets[0].type")
      assert.match(hidden.issues[0]?.expected ?? "", /text/)
      assert.match(hidden.issues[0]?.expected ?? "", /image-gallery/)
      assert.match(hidden.issues[0]?.expected ?? "", /video/)
    }

    const script = validateCreateInput(
      {
        widgets: [
          {
            type: "image-gallery",
            settings: { slides: [{ url: "javascript:alert(1)" }] },
          },
        ],
      },
      "agent",
    )
    assert.equal(script.ok, false)
    if (!script.ok)
      assert.equal(script.issues[0]?.path, "widgets[0].settings.slides[0].url")

    const data = validateCreateInput(
      {
        widgets: [
          {
            type: "image-gallery",
            settings: { slides: [{ url: "data:text/html,hi" }] },
          },
        ],
      },
      "agent",
    )
    assert.equal(data.ok, false)

    const text = validateCreateInput(
      { widgets: [{ type: "text", settings: { text: "a".repeat(20_001) } }] },
      "agent",
    )
    assert.equal(text.ok, false)
    if (!text.ok) assert.equal(text.issues[0]?.path, "widgets[0].settings.text")
    const exact = validateCreateInput(
      { widgets: [{ type: "text", settings: { text: "a".repeat(20_000) } }] },
      "agent",
    )
    assert.equal(exact.ok, true)
    const duplicate = validateCreateInput(
      {
        widgets: [
          { id: "same", type: "text" },
          { id: "same", type: "text" },
        ],
      },
      "agent",
    )
    assert.equal(duplicate.ok, false)
    if (!duplicate.ok) assert.equal(duplicate.issues[0]?.path, "widgets[1].id")
  })

  it("allows layout blocks when the caller is the editor", () => {
    const result = validateCreateInput(
      { title: "Board", widgets: [{ id: "block-1", type: "compact", w: 2, h: 2 }] },
      "ui",
    )
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(result.value.title, "Board")
    assert.equal(result.value.widgets[0]?.type, "compact")
  })
})

describe("validateDocument", () => {
  it("clamps a gallery index and keeps a remote slide", () => {
    const result = validateDocument(
      {
        version: 1,
        updatedAt: 5,
        widgets: [
          {
            id: "gallery-a",
            type: "image-gallery",
            w: 4,
            h: 3,
            x: 0,
            y: 0,
            settings: {
              slides: [{ url: "https://example.com/a.png" }],
              index: 9,
              slideshow: false,
              duration: 5,
            },
          },
        ],
      },
      "ui",
    )
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.deepEqual(result.value.widgets[0]?.settings, {
      slides: [{ url: "https://example.com/a.png" }],
      index: 0,
      slideshow: false,
      duration: 5,
    })
  })

  it("rejects an agent document that uses a layout block", () => {
    const result = validateDocument(
      {
        version: 1,
        updatedAt: 1,
        widgets: [{ id: "a", type: "compact", w: 2, h: 2, x: 0, y: 0 }],
      },
      "agent",
    )
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.issues[0]?.path, "widgets[0].type")
  })
})

describe("stored documents", () => {
  it("still accepts the seeded editor document", () => {
    assert.equal(isDocument(seedDocument()), true)
  })

  it("keeps a remote gallery url and rejects a script url", () => {
    const kept = sanitizeDocument({
      version: 1,
      updatedAt: 3,
      widgets: [
        {
          id: "gallery-a",
          type: "image-gallery",
          w: 4,
          h: 3,
          x: 0,
          y: 0,
          settings: {
            slides: [{ url: "  https://cdn.example.com/a.png  " }],
            index: 0,
            slideshow: false,
            duration: 5,
          },
        },
      ],
    })
    assert.deepEqual(kept?.widgets[0]?.settings, {
      slides: [{ url: "https://cdn.example.com/a.png" }],
      index: 0,
      slideshow: false,
      duration: 5,
    })
    const rejected = sanitizeDocument({
      version: 1,
      updatedAt: 3,
      widgets: [
        {
          id: "gallery-a",
          type: "image-gallery",
          w: 4,
          h: 3,
          x: 0,
          y: 0,
          settings: {
            slides: [{ url: "javascript:alert(1)" }],
            index: 0,
            slideshow: false,
            duration: 5,
          },
        },
      ],
    })
    assert.equal(rejected, null)
  })
})
