const STORAGE_KEY = "dashboardy.zoomOffset"

const WHEEL_STEP_PX = 48

/** How quickly the shared cell size catches the latest column step. */
const ZOOM_CELL_TAU_MS = 70

/** Ease toward the latest cell size without restarting from the last settled grid. */
export function approachCell(
  current: number,
  goal: number,
  dt: number,
  tau = ZOOM_CELL_TAU_MS,
): number {
  if (!(tau > 0)) return goal
  if (!(dt > 0)) return current
  const next = current + (goal - current) * (1 - Math.exp(-dt / tau))
  return Math.abs(goal - next) < 0.2 ? goal : next
}

export type ZoomFrame = {
  base: number
  min: number
  max: number
}

export function occupiedColumns(widgets: readonly { x: number; w: number }[]): number {
  let edge = 0
  for (const widget of widgets) {
    if (!Number.isFinite(widget.x) || !Number.isFinite(widget.w) || widget.x < 0) continue
    edge = Math.max(edge, widget.x + widget.w)
  }
  return Math.max(0, Math.ceil(edge))
}

export function zoomColumnBounds(
  baseColumns: number,
  widgets: readonly { x: number; w: number }[],
): ZoomFrame {
  const halfBase = Math.ceil(baseColumns / 2)
  const min = Math.max(halfBase, occupiedColumns(widgets))
  return { base: baseColumns, min, max: Math.max(min, baseColumns * 2) }
}

export function clampZoomColumns(
  baseColumns: number,
  offset: number,
  bounds: { min: number; max: number },
): number {
  return Math.min(bounds.max, Math.max(bounds.min, baseColumns + offset))
}

/** One visible column step. A no-op at the bound keeps the stored offset. */
export function columnStep(
  offset: number,
  baseColumns: number,
  bounds: { min: number; max: number },
  delta: number,
): number {
  const effective = clampZoomColumns(baseColumns, offset, bounds)
  const next = Math.min(bounds.max, Math.max(bounds.min, effective + delta))
  if (next === effective) return offset
  return next - baseColumns
}

/** Pinch apart grows cells (fewer columns). Pinch together shrinks them. */
export function columnsFromPinch(
  startColumns: number,
  startDistance: number,
  distance: number,
  bounds: { min: number; max: number },
): number {
  if (!(startDistance > 0) || !(distance > 0)) return startColumns
  const raw = Math.round(startColumns / (distance / startDistance))
  return Math.min(bounds.max, Math.max(bounds.min, raw))
}

export function consumeWheel(
  accum: number,
  delta: number,
  stepPx = WHEEL_STEP_PX,
): { accum: number; steps: number } {
  let next = accum + delta
  let steps = 0
  while (next >= stepPx) {
    steps += 1
    next -= stepPx
  }
  while (next <= -stepPx) {
    steps -= 1
    next += stepPx
  }
  return { accum: next, steps }
}

export function readZoomOffset(storage: Pick<Storage, "getItem"> | null): number {
  if (!storage) return 0
  const raw = storage.getItem(STORAGE_KEY)
  if (raw === null || raw.trim() === "") return 0
  const value = Number(raw)
  return Number.isInteger(value) ? value : 0
}

export function writeZoomOffset(
  offset: number,
  storage: Pick<Storage, "setItem"> | null,
): void {
  storage?.setItem(STORAGE_KEY, String(Math.trunc(offset)))
}

export function browserZoomStorage(): Storage | null {
  try {
    return localStorage
  } catch {
    return null
  }
}
