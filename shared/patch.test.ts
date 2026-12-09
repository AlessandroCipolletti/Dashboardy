import assert from "node:assert/strict"
import { describe, it } from "node:test"
import type { DashboardDocument, Widget } from "./document.js"
import { applyPatchOperations, type PatchOperation } from "./patch.js"

function text(id: string, x: number, y: number, w = 4, h = 2, value = id): Widget {
  return { id, type: "text", w, h, x, y, settings: { text: value } }
}

function target(widgets: Widget[], title = "Start") {
  return {
    title,
    document: { version: 1, updatedAt: 1, widgets } satisfies DashboardDocument,
  }
}

const board = target([text("a", 0, 0, 4, 2, "A"), text("b", 4, 0, 4, 2, "B")])

function apply(
  operations: PatchOperation[],
  mode: "agent" | "ui" = "agent",
  current = board,
) {
  return applyPatchOperations(structuredClone(current), operations, { mode, now: 50 })
}

describe("applyPatchOperations", () => {
  it("renames the dashboard and trims the title", () => {
    const renamed = apply([{ op: "setTitle", title: "  Launch  " }])
    assert.equal(renamed.ok, true)
    if (!renamed.ok) return
    assert.equal(renamed.title, "Launch")
    assert.equal(renamed.document.updatedAt, 50)
    const blank = apply([{ op: "setTitle", title: "   " }])
    assert.equal(blank.ok, true)
    if (blank.ok) assert.equal(blank.title, "Untitled dashboard")
  })

  it("adds a widget at the bottom, the top, and after another widget", () => {
    const bottom = apply([
      {
        op: "add",
        widget: { type: "text", settings: { text: "C" } },
        position: "bottom",
      },
    ])
    assert.equal(bottom.ok, true)
    if (!bottom.ok) return
    const added = bottom.document.widgets.find((widget) => widget.id === "w-1")
    assert.deepEqual(added && { x: added.x, y: added.y, w: added.w, h: added.h }, {
      x: 0,
      y: 2,
      w: 4,
      h: 2,
    })

    const top = apply([
      { op: "add", widget: { type: "text", settings: { text: "C" } }, position: "top" },
    ])
    assert.equal(top.ok, true)
    if (!top.ok) return
    assert.equal(top.document.widgets[0]?.id, "w-1")
    assert.equal(top.document.widgets[0]?.y, 0)
    assert.equal(top.document.widgets.find((widget) => widget.id === "a")?.y, 2)

    const after = apply([
      {
        op: "add",
        widget: { type: "text", settings: { text: "C" } },
        afterWidgetId: "a",
      },
    ])
    assert.equal(after.ok, true)
    if (!after.ok) return
    assert.deepEqual(
      after.document.widgets.map((widget) => widget.id),
      ["a", "w-1", "b"],
    )
    assert.equal(after.document.widgets[1]?.x, 4)
    assert.equal(after.document.widgets[2]?.x, 8)
  })

  it("updates settings and size, and rejects a size that overlaps", () => {
    const updated = apply([
      { op: "update", id: "a", settings: { text: "Updated" }, size: "small" },
    ])
    assert.equal(updated.ok, true)
    if (!updated.ok) return
    assert.deepEqual(updated.document.widgets[0]?.settings, { text: "Updated" })
    assert.equal(updated.document.widgets[0]?.w, 3)
    assert.equal(updated.document.widgets[0]?.h, 2)
    const overlap = apply([{ op: "update", id: "a", size: "wide" }])
    assert.equal(overlap.ok, false)
    if (!overlap.ok) assert.match(overlap.issues[0]?.message ?? "", /overlaps/)
  })

  it("removes a widget", () => {
    const removed = apply([{ op: "remove", id: "b" }])
    assert.equal(removed.ok, true)
    if (removed.ok) {
      assert.deepEqual(
        removed.document.widgets.map((widget) => widget.id),
        ["a"],
      )
    }
  })

  it("moves a widget to a free cell, to the top, or after another widget", () => {
    const moved = apply([{ op: "move", id: "b", x: 8, y: 0 }])
    assert.equal(moved.ok, true)
    if (!moved.ok) return
    assert.equal(moved.document.widgets.find((widget) => widget.id === "b")?.x, 8)
    assert.equal(moved.document.widgets.find((widget) => widget.id === "a")?.x, 0)
    const blocked = apply([{ op: "move", id: "b", x: 0, y: 0 }])
    assert.equal(blocked.ok, false)
    const top = apply([{ op: "move", id: "a", position: "top" }])
    assert.equal(top.ok, true)
    if (top.ok) {
      assert.equal(top.document.widgets[0]?.id, "a")
      assert.equal(top.document.widgets.find((widget) => widget.id === "b")?.y, 2)
    }
    const after = apply([{ op: "move", id: "a", afterWidgetId: "b" }])
    assert.equal(after.ok, true)
    if (after.ok) assert.equal(after.document.widgets.at(-1)?.id, "a")
  })

  it("repacks widgets in the requested order and keeps omitted ids", () => {
    const reordered = apply([{ op: "reorder", ids: ["b"] }])
    assert.equal(reordered.ok, true)
    if (!reordered.ok) return
    assert.deepEqual(
      reordered.document.widgets.map((widget) => widget.id),
      ["b", "a"],
    )
    assert.equal(reordered.document.widgets[0]?.x, 0)
    assert.equal(reordered.document.widgets[1]?.x, 4)
  })

  it("rolls back the whole batch when a later operation fails", () => {
    const current = structuredClone(board)
    const failed = applyPatchOperations(
      current,
      [
        { op: "setTitle", title: "Renamed" },
        { op: "remove", id: "missing" },
      ],
      { mode: "agent", now: 50 },
    )
    assert.equal(failed.ok, false)
    if (!failed.ok) assert.equal(failed.issues[0]?.path, "operations[1].id")
    assert.deepEqual(current, board)
    const both = apply([
      { op: "setTitle", title: "Renamed" },
      { op: "remove", id: "b" },
    ])
    assert.equal(both.ok, true)
    if (both.ok) {
      assert.equal(both.title, "Renamed")
      assert.equal(both.document.widgets.length, 1)
    }
  })

  it("rejects layout blocks for agents, unknown anchors, and a full board", () => {
    const compact = apply([{ op: "add", widget: { type: "compact" } }])
    assert.equal(compact.ok, false)
    if (!compact.ok) assert.equal(compact.issues[0]?.path, "operations[0].widget.type")
    const allowed = apply([{ op: "add", widget: { type: "compact" } }], "ui", target([]))
    assert.equal(allowed.ok, true)
    if (allowed.ok) assert.equal(allowed.document.widgets[0]?.w, 1)
    const missing = apply([
      { op: "add", widget: { type: "text" }, afterWidgetId: "nope" },
    ])
    assert.equal(missing.ok, false)
    if (!missing.ok) assert.equal(missing.issues[0]?.path, "operations[0].afterWidgetId")
    const full = apply(
      [{ op: "add", widget: { type: "text" } }],
      "agent",
      target(Array.from({ length: 60 }, (_, index) => text(`n-${index}`, 0, 0, 1, 1))),
    )
    assert.equal(full.ok, false)
    if (!full.ok) assert.equal(full.issues[0]?.path, "operations[0].widget")
    const empty = apply([])
    assert.equal(empty.ok, false)
    if (!empty.ok) assert.equal(empty.issues[0]?.path, "operations")
  })
})
