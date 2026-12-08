import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { baseColumnsForWidth, cellRect, computeGrid } from "./metrics"

describe("baseColumnsForWidth", () => {
  it("adds two columns on phone and tablet widths", () => {
    assert.equal(baseColumnsForWidth(359), 4)
    assert.equal(baseColumnsForWidth(440), 6)
    assert.equal(baseColumnsForWidth(744), 8)
    assert.equal(baseColumnsForWidth(956), 10)
    assert.equal(baseColumnsForWidth(768), 10)
  })

  it("keeps desktop tiers from 1500px upward", () => {
    assert.equal(baseColumnsForWidth(1499), 10)
    assert.equal(baseColumnsForWidth(1600), 12)
    assert.equal(baseColumnsForWidth(1800), 14)
    assert.equal(baseColumnsForWidth(2000), 16)
    assert.equal(baseColumnsForWidth(2300), 18)
    assert.equal(baseColumnsForWidth(2500), 22)
  })
})

describe("computeGrid", () => {
  it("uses the width default when no column override is passed", () => {
    const grid = computeGrid(440)
    assert.equal(grid.columns, 6)
    assert.ok(grid.cell > 0)
  })

  it("overrides the column count and keeps equal spans square", () => {
    const grid = computeGrid(1200, 7)
    const padding = 24
    const gap = 12
    const cell = (1200 - padding * 2 - gap * 6) / 7
    assert.equal(grid.columns, 7)
    assert.equal(grid.padding, padding)
    assert.equal(grid.gap, gap)
    assert.equal(grid.cell, cell)
    const box = cellRect(grid, 0, 0, 3, 3)
    assert.equal(box.width, box.height)
  })
})
