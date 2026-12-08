export type GridMetrics = {
  padding: number
  gap: number
  columns: number
  cell: number
  radius: number
  width: number
}

// Even column counts for the CSS widths of current phones and iPads.
// iPhone Pro Max is 440×956: 6 portrait, 10 landscape.
// iPad mini is 744×1133: 8 portrait, 10 landscape.
// A 9.7" iPad is 768 wide in portrait, so it stays at 10.
// Wider desktops keep the previous proportion, about 16 columns at 1920.
export function baseColumnsForWidth(width: number): number {
  if (width < 360) return 4
  if (width < 600) return 6
  if (width < 768) return 8
  if (width < 1280) return 10
  if (width < 1500) return 10
  if (width < 1700) return 12
  if (width < 1900) return 14
  if (width < 2200) return 16
  if (width < 2500) return 18
  return 22
}

export const DEFAULT_GAP = 12

/**
 * Gap and the thick cell frame shrink with zoom-out only.
 * Default zoom keeps the full size; double columns halves it; zoom-in never grows it.
 */
export function chromeScale(columns: number, baseColumns: number): number {
  if (!(columns > 0) || !(baseColumns > 0)) return 1
  return Math.min(1, Math.max(0.5, baseColumns / columns))
}

export function computeGrid(viewportWidth: number, columns?: number): GridMetrics {
  const width = Math.max(280, Math.floor(viewportWidth))
  const padding = width < 768 ? 12 : 24
  const base = baseColumnsForWidth(width)
  const resolved = columns !== undefined && columns > 0 ? Math.floor(columns) : base
  const gap = DEFAULT_GAP * chromeScale(resolved, base)
  const available = width - padding * 2
  const cell = (available - gap * (resolved - 1)) / resolved
  const radius = Math.max(10, Math.round(cell * 0.14))
  return { padding, gap, columns: resolved, cell, radius, width }
}

/** Same column count, with a shared live cell size and gap while zooming. */
export function withVisualChrome(
  metrics: GridMetrics,
  cell: number,
  gap: number,
): GridMetrics {
  return {
    ...metrics,
    cell,
    gap,
    radius: Math.max(10, Math.round(cell * 0.14)),
  }
}

function spanPixels(metrics: GridMetrics, span: number): number {
  if (span <= 0) return 0
  return span * metrics.cell + (span - 1) * metrics.gap
}

export function cellOrigin(
  metrics: GridMetrics,
  x: number,
  y: number,
): { left: number; top: number } {
  const stride = metrics.cell + metrics.gap
  return {
    left: metrics.padding + x * stride,
    top: metrics.padding + y * stride,
  }
}

export function cellRect(
  metrics: GridMetrics,
  x: number,
  y: number,
  w: number,
  h: number,
): { left: number; top: number; width: number; height: number } {
  const origin = cellOrigin(metrics, x, y)
  return {
    left: origin.left,
    top: origin.top,
    width: spanPixels(metrics, w),
    height: spanPixels(metrics, h),
  }
}

export function rowsInViewport(metrics: GridMetrics, viewportHeight: number): number {
  const stride = metrics.cell + metrics.gap
  return Math.max(1, Math.ceil(Math.max(0, viewportHeight) / stride))
}

// Largest row span whose boxes fit in the viewport. One gap is not counted
// after the last row, so this is the tallest a widget is allowed to be.
export function rowsOnScreen(metrics: GridMetrics, viewportHeight: number): number {
  const stride = metrics.cell + metrics.gap
  const height = Math.max(0, viewportHeight)
  if (height < metrics.cell) return 1
  return Math.max(1, Math.floor((height + metrics.gap) / stride))
}

const SHADOW_CLEARANCE = 24

export function canvasHeight(metrics: GridMetrics, rows: number): number {
  return metrics.padding * 2 + spanPixels(metrics, Math.max(rows, 1)) + SHADOW_CLEARANCE
}

export function pixelToCell(
  metrics: GridMetrics,
  localX: number,
  localY: number,
): { x: number; y: number; inside: boolean } {
  const stride = metrics.cell + metrics.gap
  const x = localX - metrics.padding
  const y = localY - metrics.padding
  if (x < 0 || y < 0) return { x: 0, y: 0, inside: false }
  const column = Math.floor(x / stride)
  const row = Math.floor(y / stride)
  const localColumn = x - column * stride
  const localRow = y - row * stride
  const inside =
    column >= 0 &&
    column < metrics.columns &&
    localColumn <= metrics.cell &&
    localRow <= metrics.cell
  return {
    x: Math.max(0, Math.min(column, metrics.columns - 1)),
    y: Math.max(0, row),
    inside,
  }
}
