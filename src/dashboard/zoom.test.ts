import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  approachCell,
  clampZoomColumns,
  columnStep,
  columnsFromPinch,
  consumeWheel,
  occupiedColumns,
  readZoomOffset,
  writeZoomOffset,
  zoomColumnBounds,
} from "./zoom"

describe("zoomColumnBounds", () => {
  it("limits an empty board to half and double the default", () => {
    const bounds = zoomColumnBounds(6, [])
    assert.deepEqual({ min: bounds.min, max: bounds.max }, { min: 3, max: 12 })
    const desktop = zoomColumnBounds(12, [])
    assert.deepEqual({ min: desktop.min, max: desktop.max }, { min: 6, max: 24 })
  })

  it("raises the floor to the rightmost widget edge", () => {
    const bounds = zoomColumnBounds(12, [
      { x: 0, w: 4 },
      { x: 8, w: 4 },
    ])
    assert.equal(occupiedColumns([{ x: 8, w: 4 }]), 12)
    assert.equal(bounds.min, 12)
    assert.equal(bounds.max, 24)
  })

  it("ignores widgets that are not placed yet", () => {
    const bounds = zoomColumnBounds(10, [{ x: -1, w: 4 }])
    assert.equal(bounds.min, 5)
  })

  it("lets occupancy win when it is wider than double the default", () => {
    const bounds = zoomColumnBounds(6, [{ x: 10, w: 4 }])
    assert.equal(bounds.min, 14)
    assert.equal(bounds.max, 14)
  })
})

describe("clampZoomColumns", () => {
  it("keeps a deep stored offset and reclamps it for the current screen", () => {
    const phone = zoomColumnBounds(6, [])
    assert.equal(clampZoomColumns(6, 10, phone), 12)
    const desktop = zoomColumnBounds(12, [])
    assert.equal(clampZoomColumns(12, 10, desktop), 22)
  })

  it("never goes below occupancy after a resize", () => {
    const bounds = zoomColumnBounds(10, [{ x: 6, w: 4 }])
    assert.equal(bounds.min, 10)
    assert.equal(clampZoomColumns(10, -8, bounds), 10)
  })
})

describe("columnStep", () => {
  it("steps one visible column from a clamped offset", () => {
    const bounds = zoomColumnBounds(6, [])
    assert.equal(columnStep(10, 6, bounds, -1), 5)
    assert.equal(clampZoomColumns(6, 5, bounds), 11)
  })

  it("does not drift past the bound", () => {
    const bounds = zoomColumnBounds(6, [])
    assert.equal(columnStep(-3, 6, bounds, -1), -3)
    assert.equal(columnStep(-10, 6, bounds, -1), -10)
    assert.equal(columnStep(6, 6, bounds, 1), 6)
  })

  it("collapses an unreachable offset when the visible count changes", () => {
    const bounds = zoomColumnBounds(6, [])
    assert.equal(columnStep(-10, 6, bounds, 1), -2)
    assert.equal(clampZoomColumns(6, -2, bounds), 4)
  })
})

describe("columnsFromPinch", () => {
  it("maps finger distance onto integer columns", () => {
    const bounds = zoomColumnBounds(10, [])
    assert.equal(columnsFromPinch(10, 100, 200, bounds), 5)
    assert.equal(columnsFromPinch(10, 100, 50, bounds), 20)
    assert.equal(columnsFromPinch(10, 100, 20, bounds), 20)
  })
})

describe("consumeWheel", () => {
  it("emits one step per threshold and keeps the remainder", () => {
    const first = consumeWheel(0, 40, 90)
    assert.deepEqual(first, { accum: 40, steps: 0 })
    const second = consumeWheel(first.accum, 60, 90)
    assert.deepEqual(second, { accum: 10, steps: 1 })
    const back = consumeWheel(0, -180, 90)
    assert.deepEqual(back, { accum: 0, steps: -2 })
  })
})

describe("approachCell", () => {
  it("moves toward the new size from the current one", () => {
    assert.equal(approachCell(100, 100, 16), 100)
    const next = approachCell(100, 80, 70)
    assert.ok(next < 100 && next > 80)
  })
})

describe("zoom offset storage", () => {
  it("reads and writes an integer offset", () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => {
        values.set(key, value)
      },
    }
    assert.equal(readZoomOffset(storage), 0)
    writeZoomOffset(-4, storage)
    assert.equal(readZoomOffset(storage), -4)
    values.set("dashboardy.zoomOffset", "nope")
    assert.equal(readZoomOffset(storage), 0)
  })
})
