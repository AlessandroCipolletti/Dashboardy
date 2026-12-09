import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  CANONICAL_COLUMNS,
  CANONICAL_SCREEN,
  autoLayoutWidgets,
  insertWidgetAt,
  reorderWidgets,
  type WidgetDraft,
} from "../src/grid/pack.js"
import type { Widget } from "./document.js"

function spot(
  widgets: Widget[],
  id: string,
): { x: number; y: number; w: number; h: number } {
  const widget = widgets.find((item) => item.id === id)
  assert.ok(widget)
  return { x: widget.x, y: widget.y, w: widget.w, h: widget.h }
}

describe("canonical grid", () => {
  it("packs on a 12 by 40 board", () => {
    const draft: WidgetDraft = { type: "text", size: "medium" }
    assert.equal(CANONICAL_COLUMNS, 12)
    assert.deepEqual(CANONICAL_SCREEN, { columns: 12, rows: 40 })
    assert.equal(draft.size, "medium")
  })
})

describe("autoLayoutWidgets", () => {
  it("assigns ids and packs omitted coordinates in order", () => {
    const widgets = autoLayoutWidgets([
      { type: "text", size: "wide" },
      { id: "note", type: "text" },
    ])
    assert.deepEqual(spot(widgets, "w-1"), { x: 0, y: 0, w: 6, h: 2 })
    assert.deepEqual(spot(widgets, "note"), { x: 6, y: 0, w: 4, h: 2 })
  })

  it("keeps an explicit cell and packs an omitted widget around it", () => {
    const widgets = autoLayoutWidgets([
      { id: "float", type: "text", w: 4, h: 2, settings: { text: "Hello" } },
      { id: "fixed", type: "text", w: 4, h: 2, x: 0, y: 0 },
    ])
    assert.deepEqual(spot(widgets, "fixed"), { x: 0, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "float"), { x: 4, y: 0, w: 4, h: 2 })
    assert.deepEqual(widgets.find((widget) => widget.id === "float")?.settings, {
      text: "Hello",
    })
  })

  it("keeps a free explicit cell and moves a collision", () => {
    const widgets = autoLayoutWidgets([
      { id: "a", type: "text", w: 4, h: 2, x: 0, y: 0 },
      { id: "b", type: "text", w: 4, h: 2, x: 0, y: 0 },
    ])
    assert.deepEqual(spot(widgets, "a"), { x: 0, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "b"), { x: 4, y: 0, w: 4, h: 2 })
  })

  it("uses a semantic size when the explicit size is illegal", () => {
    const widgets = autoLayoutWidgets([{ type: "text", w: 13, h: 2, size: "small" }])
    assert.deepEqual(spot(widgets, "w-1"), { x: 0, y: 0, w: 3, h: 2 })
  })

  it("falls back to the smallest legal size", () => {
    const widgets = autoLayoutWidgets([{ type: "compact", w: 5, h: 5 }])
    assert.deepEqual(spot(widgets, "w-1"), { x: 0, y: 0, w: 1, h: 1 })
  })

  it("does not reuse an id that already exists", () => {
    const widgets = autoLayoutWidgets(
      [{ type: "text" }],
      [{ id: "w-1", type: "text", w: 4, h: 2, x: 0, y: 0 }],
    )
    assert.equal(widgets[1]?.id, "w-2")
    assert.deepEqual(spot(widgets, "w-2"), { x: 4, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "w-1"), { x: 0, y: 0, w: 4, h: 2 })
  })
})

describe("insertWidgetAt", () => {
  const existing = autoLayoutWidgets([
    { id: "a", type: "text", w: 4, h: 2 },
    { id: "b", type: "text", w: 4, h: 2 },
    { id: "c", type: "text", w: 4, h: 2 },
  ])

  it("places a widget on the next row below the occupied cells", () => {
    const widgets = insertWidgetAt(
      existing,
      { id: "d", type: "text", w: 4, h: 2 },
      {
        position: "bottom",
      },
    )
    assert.deepEqual(spot(widgets, "a"), { x: 0, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "d"), { x: 0, y: 2, w: 4, h: 2 })
  })

  it("shifts the board down and puts the new widget on the first row", () => {
    const first = existing[0]
    assert.ok(first)
    const widgets = insertWidgetAt(
      [first],
      { id: "d", type: "text", w: 6, h: 2 },
      { position: "top" },
    )
    assert.deepEqual(spot(widgets, "d"), { x: 0, y: 0, w: 6, h: 2 })
    assert.deepEqual(spot(widgets, "a"), { x: 0, y: 2, w: 4, h: 2 })
  })

  it("packs below the board when the anchor id does not exist", () => {
    const widgets = insertWidgetAt(
      existing,
      { id: "d", type: "text", w: 4, h: 2 },
      { afterWidgetId: "missing" },
    )
    assert.deepEqual(spot(widgets, "a"), { x: 0, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "d"), { x: 0, y: 2, w: 4, h: 2 })
  })

  it("inserts after a widget and reflows the ones that follow", () => {
    const widgets = insertWidgetAt(
      existing,
      { id: "d", type: "text", w: 4, h: 2 },
      { afterWidgetId: "a" },
    )
    assert.deepEqual(spot(widgets, "a"), { x: 0, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "d"), { x: 4, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "b"), { x: 8, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(widgets, "c"), { x: 0, y: 2, w: 4, h: 2 })
  })
})

describe("reorderWidgets", () => {
  it("repacks the 12-column grid in the requested order", () => {
    const widgets = autoLayoutWidgets([
      { id: "a", type: "text", w: 4, h: 2 },
      { id: "b", type: "text", w: 4, h: 2 },
      { id: "c", type: "text", w: 4, h: 2 },
    ])
    const flipped = reorderWidgets(widgets, ["c", "a"])
    assert.deepEqual(
      flipped.map((widget) => widget.id),
      ["c", "a", "b"],
    )
    assert.deepEqual(spot(flipped, "c"), { x: 0, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(flipped, "a"), { x: 4, y: 0, w: 4, h: 2 })
    assert.deepEqual(spot(flipped, "b"), { x: 8, y: 0, w: 4, h: 2 })
  })
})
