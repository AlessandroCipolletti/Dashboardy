import type { GridMetrics } from "../grid/metrics"
import { rowsOnScreen } from "../grid/metrics"
import type { Screen, WidgetTypeId } from "../../shared/widgets.js"

export {
  catalog,
  widgetTypeIds,
  isWidgetTypeId,
  widgetType,
  isAllowedSize,
  fitsOnScreen,
  fittingSizes,
  defaultSize,
  canResize,
  resizeAxes,
  resizeExtent,
  displaySize,
} from "../../shared/widgets.js"
export type { Screen, SemanticSize, WidgetTypeId } from "../../shared/widgets.js"

/** True when a widget already handles multi-touch, so dashboard pinch stays out. */
export function ownsTouchGestures(type: WidgetTypeId): boolean {
  return type === "image-gallery"
}

export function screenLimits(metrics: GridMetrics, viewportHeight: number): Screen {
  return { columns: metrics.columns, rows: rowsOnScreen(metrics, viewportHeight) }
}
