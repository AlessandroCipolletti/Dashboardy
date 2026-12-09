import type { Widget } from "./document.js"
import {
  defaultSize,
  isAllowedSize,
  isWidgetTypeId,
  widgetType,
  type SemanticSize,
  type WidgetTypeId,
} from "./widgets.js"

export type GridItem = {
  id: string
  w: number
  h: number
}

export type Placement = {
  x: number
  y: number
  w: number
  h: number
}

export const CANONICAL_COLUMNS = 12

export const CANONICAL_SCREEN = { columns: CANONICAL_COLUMNS, rows: 40 }

const WIDGET_ID = /^[A-Za-z0-9-]+$/

export type WidgetDraft = {
  id?: string
  type: WidgetTypeId
  w?: number
  h?: number
  x?: number
  y?: number
  size?: SemanticSize
  settings?: Widget["settings"]
}

export function pack(
  items: GridItem[],
  columns: number,
  reserved?: Placement & { id: string },
): Map<string, Placement> {
  const occupied = new Set<string>()
  const placements = new Map<string, Placement>()
  const key = (x: number, y: number) => `${x},${y}`

  const mark = (x: number, y: number, w: number, h: number) => {
    for (let row = 0; row < h; row += 1) {
      for (let column = 0; column < w; column += 1) occupied.add(key(x + column, y + row))
    }
  }

  const fits = (x: number, y: number, w: number, h: number) => {
    if (x < 0 || y < 0 || x + w > columns) return false
    for (let row = 0; row < h; row += 1) {
      for (let column = 0; column < w; column += 1) {
        if (occupied.has(key(x + column, y + row))) return false
      }
    }
    return true
  }

  const place = (id: string, x: number, y: number, w: number, h: number) => {
    placements.set(id, { x, y, w, h })
    mark(x, y, w, h)
  }

  if (reserved) {
    const w = Math.max(1, Math.min(reserved.w, columns))
    const h = Math.max(1, reserved.h)
    const x = Math.max(0, Math.min(reserved.x, Math.max(0, columns - w)))
    const y = Math.max(0, reserved.y)
    place(reserved.id, x, y, w, h)
  }

  for (const item of items) {
    if (reserved && item.id === reserved.id) continue
    const w = Math.max(1, Math.min(item.w, columns))
    const h = Math.max(1, item.h)
    let placed = false
    for (let y = 0; y < 400 && !placed; y += 1) {
      for (let x = 0; x <= columns - w; x += 1) {
        if (!fits(x, y, w, h)) continue
        place(item.id, x, y, w, h)
        placed = true
        break
      }
    }
    if (!placed) place(item.id, 0, 400, w, h)
  }

  return placements
}

export function covers(placement: Placement, x: number, y: number): boolean {
  return (
    x >= placement.x &&
    x < placement.x + placement.w &&
    y >= placement.y &&
    y < placement.y + placement.h
  )
}

type ResolvedDraft = {
  id: string
  type: WidgetTypeId
  w: number
  h: number
  settings?: Widget["settings"]
  explicit: { x: number; y: number } | null
}

function cellKey(x: number, y: number): string {
  return `${x},${y}`
}

function blocked(
  occupied: Set<string>,
  x: number,
  y: number,
  w: number,
  h: number,
  columns: number,
): boolean {
  if (x < 0 || y < 0 || x + w > columns) return true
  for (let row = 0; row < h; row += 1) {
    for (let column = 0; column < w; column += 1) {
      if (occupied.has(cellKey(x + column, y + row))) return true
    }
  }
  return false
}

function markCells(
  occupied: Set<string>,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  if (x < 0 || y < 0) return
  for (let row = 0; row < h; row += 1) {
    for (let column = 0; column < w; column += 1) {
      occupied.add(cellKey(x + column, y + row))
    }
  }
}

function firstFit(
  occupied: Set<string>,
  w: number,
  h: number,
  columns: number,
  start: { x: number; y: number } = { x: 0, y: 0 },
): { x: number; y: number } {
  const startIndex = start.y * columns + start.x
  for (let y = 0; y < 400; y += 1) {
    for (let x = 0; x <= columns - w; x += 1) {
      if (y * columns + x < startIndex) continue
      if (!blocked(occupied, x, y, w, h, columns)) return { x, y }
    }
  }
  return { x: 0, y: 400 }
}

function assignId(requested: string | undefined, used: Set<string>): string {
  if (
    requested &&
    requested.length >= 1 &&
    requested.length <= 64 &&
    WIDGET_ID.test(requested) &&
    !used.has(requested)
  ) {
    used.add(requested)
    return requested
  }
  let n = 1
  while (used.has(`w-${n}`)) n += 1
  const id = `w-${n}`
  used.add(id)
  return id
}

function resolveSize(draft: WidgetDraft): { w: number; h: number } {
  const type = draft.type
  if (
    draft.w !== undefined &&
    draft.h !== undefined &&
    isAllowedSize(type, draft.w, draft.h) &&
    draft.w <= CANONICAL_COLUMNS &&
    draft.h <= CANONICAL_SCREEN.rows
  ) {
    return { w: draft.w, h: draft.h }
  }
  if (draft.size) {
    const semantic = widgetType(type).semanticSizes?.[draft.size]
    if (
      semantic &&
      isAllowedSize(type, semantic.w, semantic.h) &&
      semantic.w <= CANONICAL_COLUMNS &&
      semantic.h <= CANONICAL_SCREEN.rows
    ) {
      return semantic
    }
  }
  return defaultSize(type, CANONICAL_SCREEN)
}

function explicitSpot(
  draft: WidgetDraft,
  w: number,
  h: number,
): { x: number; y: number } | null {
  if (draft.x === undefined || draft.y === undefined) return null
  if (!Number.isInteger(draft.x) || !Number.isInteger(draft.y)) return null
  if (draft.x < 0 || draft.y < 0 || draft.x > 400 || draft.y > 400) return null
  if (draft.x + w > CANONICAL_COLUMNS || draft.y + h > 400) return null
  return { x: draft.x, y: draft.y }
}

function resolveDraft(draft: WidgetDraft, used: Set<string>): ResolvedDraft {
  if (!isWidgetTypeId(draft.type)) throw new Error(`Unknown widget type: ${draft.type}`)
  const size = resolveSize(draft)
  const resolved: ResolvedDraft = {
    id: assignId(draft.id, used),
    type: draft.type,
    w: size.w,
    h: size.h,
    explicit: explicitSpot(draft, size.w, size.h),
  }
  if (draft.settings !== undefined) resolved.settings = draft.settings
  return resolved
}

function toWidget(item: ResolvedDraft, spot: { x: number; y: number }): Widget {
  const widget: Widget = {
    id: item.id,
    type: item.type,
    w: item.w,
    h: item.h,
    x: spot.x,
    y: spot.y,
  }
  if (item.settings !== undefined) widget.settings = item.settings
  return widget
}

function readingOrder(widgets: Widget[]): Widget[] {
  return [...widgets].sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id))
}

function placeResolved(items: ResolvedDraft[], existing: Widget[]): Widget[] {
  const occupied = new Set<string>()
  for (const widget of existing)
    markCells(occupied, widget.x, widget.y, widget.w, widget.h)
  const spots = new Map<string, { x: number; y: number }>()
  const floating: ResolvedDraft[] = []
  for (const item of items) {
    if (
      item.explicit &&
      !blocked(
        occupied,
        item.explicit.x,
        item.explicit.y,
        item.w,
        item.h,
        CANONICAL_COLUMNS,
      )
    ) {
      spots.set(item.id, item.explicit)
      markCells(occupied, item.explicit.x, item.explicit.y, item.w, item.h)
    } else {
      floating.push(item)
    }
  }
  for (const item of floating) {
    const spot = firstFit(occupied, item.w, item.h, CANONICAL_COLUMNS)
    spots.set(item.id, spot)
    markCells(occupied, spot.x, spot.y, item.w, item.h)
  }
  return items.map((item) => toWidget(item, spots.get(item.id) ?? { x: 0, y: 0 }))
}

/** Places drafts on the 12-column grid. Existing widgets keep their cells. */
export function autoLayoutWidgets(
  inputs: WidgetDraft[],
  existing: Widget[] = [],
): Widget[] {
  const used = new Set(existing.map((widget) => widget.id))
  const resolved = inputs.map((draft) => resolveDraft(draft, used))
  return [...existing, ...placeResolved(resolved, existing)]
}

function bottomOf(widgets: Widget[]): number {
  let bottom = 0
  for (const widget of widgets) {
    if (widget.y < 0) continue
    bottom = Math.max(bottom, widget.y + widget.h)
  }
  return bottom
}

function packAfter(
  kept: Widget[],
  rest: ResolvedDraft[],
  start: { x: number; y: number },
): Widget[] {
  const occupied = new Set<string>()
  for (const widget of kept) markCells(occupied, widget.x, widget.y, widget.w, widget.h)
  let cursor = start
  const packed: Widget[] = []
  for (const item of rest) {
    const spot = firstFit(occupied, item.w, item.h, CANONICAL_COLUMNS, cursor)
    markCells(occupied, spot.x, spot.y, item.w, item.h)
    packed.push(toWidget(item, spot))
    const nextX = spot.x + item.w
    cursor =
      nextX >= CANONICAL_COLUMNS ? { x: 0, y: spot.y + 1 } : { x: nextX, y: spot.y }
  }
  return packed
}

export function insertWidgetAt(
  existing: Widget[],
  draft: WidgetDraft,
  where: { position?: "top" | "bottom"; afterWidgetId?: string } = {},
): Widget[] {
  const used = new Set(existing.map((widget) => widget.id))
  const resolved = resolveDraft(draft, used)
  if (where.afterWidgetId) {
    const ordered = readingOrder(existing)
    const index = ordered.findIndex((widget) => widget.id === where.afterWidgetId)
    if (index >= 0) {
      const before = ordered.slice(0, index + 1)
      const after = ordered.slice(index + 1)
      const anchor = before[index]
      if (!anchor)
        return [
          ...existing,
          ...placeResolved([resolved], existing).slice(existing.length),
        ]
      const startX = anchor.x + anchor.w
      const start =
        anchor.x < 0 || startX >= CANONICAL_COLUMNS
          ? { x: 0, y: Math.max(0, anchor.y) + (anchor.y < 0 ? 0 : anchor.h) }
          : { x: startX, y: Math.max(0, anchor.y) }
      const afterDrafts: ResolvedDraft[] = after.map((widget) => ({
        id: widget.id,
        type: widget.type,
        w: widget.w,
        h: widget.h,
        explicit: null,
        ...(widget.settings !== undefined ? { settings: widget.settings } : {}),
      }))
      return [...before, ...packAfter(before, [resolved, ...afterDrafts], start)]
    }
  }
  if (where.position === "top") {
    const shifted = existing.map((widget) =>
      widget.y < 0 ? widget : { ...widget, y: widget.y + resolved.h },
    )
    const placed = toWidget(resolved, { x: 0, y: 0 })
    return [placed, ...shifted]
  }
  const occupied = new Set<string>()
  for (const widget of existing)
    markCells(occupied, widget.x, widget.y, widget.w, widget.h)
  const spot = firstFit(occupied, resolved.w, resolved.h, CANONICAL_COLUMNS, {
    x: 0,
    y: bottomOf(existing),
  })
  return [...existing, toWidget(resolved, spot)]
}

export function reorderWidgets(existing: Widget[], orderedIds: string[]): Widget[] {
  const byId = new Map(existing.map((widget) => [widget.id, widget]))
  const used = new Set<string>()
  const ordered: Widget[] = []
  for (const id of orderedIds) {
    const widget = byId.get(id)
    if (!widget || used.has(id)) continue
    used.add(id)
    ordered.push(widget)
  }
  for (const widget of readingOrder(existing)) {
    if (used.has(widget.id)) continue
    ordered.push(widget)
  }
  const placements = pack(
    ordered.map((widget) => ({ id: widget.id, w: widget.w, h: widget.h })),
    CANONICAL_COLUMNS,
  )
  return ordered.map((widget) => {
    const spot = placements.get(widget.id)
    return { ...widget, x: spot?.x ?? 0, y: spot?.y ?? 0 }
  })
}
