import {
  MAX_TITLE_LENGTH,
  MAX_WIDGETS,
  validateCreateInput,
  type AgentWidgetInput,
  type DashboardDocument,
  type ValidationIssue,
  type ValidateMode,
  type Widget,
} from "./document.js"
import {
  CANONICAL_COLUMNS,
  insertWidgetAt,
  reorderWidgets,
  type WidgetDraft,
} from "./pack.js"
import { widgetType, type SemanticSize } from "./widgets.js"

export type PatchOperation =
  | { op: "setTitle"; title: string }
  | {
      op: "add"
      widget: AgentWidgetInput
      position?: "top" | "bottom"
      afterWidgetId?: string
    }
  | {
      op: "update"
      id: string
      settings?: unknown
      w?: number
      h?: number
      size?: SemanticSize
    }
  | { op: "remove"; id: string }
  | {
      op: "move"
      id: string
      x?: number
      y?: number
      position?: "top" | "bottom"
      afterWidgetId?: string
    }
  | { op: "reorder"; ids: string[] }

type Working = { title: string; widgets: Widget[] }

const BOARD_ROWS = 400

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function issue(path: string, message: string, expected?: string): ValidationIssue {
  return expected === undefined ? { path, message } : { path, message, expected }
}

function prefixIssues(
  issues: ValidationIssue[],
  from: string,
  to: string,
): ValidationIssue[] {
  return issues.map((item) => {
    if (item.path === from) return { ...item, path: to }
    if (item.path.startsWith(`${from}.`) || item.path.startsWith(`${from}[`)) {
      return { ...item, path: `${to}${item.path.slice(from.length)}` }
    }
    return { ...item, path: to }
  })
}

function overlaps(a: Widget, b: Widget): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y
}

function fits(widget: Widget): boolean {
  return (
    widget.x >= 0 &&
    widget.y >= 0 &&
    widget.x + widget.w <= CANONICAL_COLUMNS &&
    widget.y + widget.h <= BOARD_ROWS
  )
}

function boardIssue(widgets: Widget[], path: string): ValidationIssue | null {
  if (widgets.every(fits)) return null
  return issue(path, "The widgets do not fit on the 12-column grid.")
}

function readPosition(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): "top" | "bottom" | undefined | null {
  if (value === undefined) return undefined
  if (value === "top" || value === "bottom") return value
  issues.push(issue(path, "Position must be top or bottom.", "top, bottom"))
  return null
}

function draftOf(widget: Widget): WidgetDraft {
  return {
    id: widget.id,
    type: widget.type,
    w: widget.w,
    h: widget.h,
    ...(widget.settings !== undefined ? { settings: widget.settings } : {}),
  }
}

function applySetTitle(
  working: Working,
  record: Record<string, unknown>,
  path: string,
): ValidationIssue[] {
  const title = record.title
  if (typeof title !== "string") {
    return [
      issue(
        `${path}.title`,
        "Expected a string.",
        `a title up to ${MAX_TITLE_LENGTH} characters`,
      ),
    ]
  }
  const trimmed = title.trim()
  const next = trimmed.length === 0 ? "Untitled dashboard" : trimmed
  if (next.length > MAX_TITLE_LENGTH) {
    return [
      issue(
        `${path}.title`,
        `Title is longer than ${MAX_TITLE_LENGTH} characters.`,
        `1 to ${MAX_TITLE_LENGTH} characters`,
      ),
    ]
  }
  working.title = next
  return []
}

function applyAdd(
  working: Working,
  record: Record<string, unknown>,
  path: string,
  mode: ValidateMode,
): ValidationIssue[] {
  const position = readPosition(record.position, `${path}.position`, [])
  if (position === null) {
    return [issue(`${path}.position`, "Position must be top or bottom.", "top, bottom")]
  }
  if (working.widgets.length >= MAX_WIDGETS) {
    return [
      issue(
        `${path}.widget`,
        `A dashboard can hold at most ${MAX_WIDGETS} widgets.`,
        `0 to ${MAX_WIDGETS} widgets`,
      ),
    ]
  }
  const parsed = validateCreateInput({ widgets: [record.widget] }, mode)
  if (!parsed.ok) return prefixIssues(parsed.issues, "widgets[0]", `${path}.widget`)
  const widget = parsed.value.widgets[0]
  if (!widget) return [issue(`${path}.widget`, "Expected a widget object.")]
  if (widget.id !== undefined && working.widgets.some((item) => item.id === widget.id)) {
    return [issue(`${path}.widget.id`, "Widget id is already used.")]
  }
  const after = record.afterWidgetId
  if (after !== undefined) {
    if (typeof after !== "string" || !working.widgets.some((item) => item.id === after)) {
      return [issue(`${path}.afterWidgetId`, "Widget was not found.")]
    }
    working.widgets = insertWidgetAt(working.widgets, widget, { afterWidgetId: after })
  } else {
    working.widgets = insertWidgetAt(working.widgets, widget, {
      position: position ?? "bottom",
    })
  }
  const fit = boardIssue(working.widgets, path)
  return fit ? [fit] : []
}

function applyUpdate(
  working: Working,
  record: Record<string, unknown>,
  path: string,
  mode: ValidateMode,
): ValidationIssue[] {
  if (typeof record.id !== "string") {
    return [issue(`${path}.id`, "Expected a widget id.")]
  }
  const index = working.widgets.findIndex((widget) => widget.id === record.id)
  const current = working.widgets[index]
  if (!current) return [issue(`${path}.id`, "Widget was not found.")]
  const probe: Record<string, unknown> = { type: current.type, id: current.id }
  if (record.w !== undefined || record.h !== undefined) {
    probe.w = record.w
    probe.h = record.h
  }
  if (record.size !== undefined) probe.size = record.size
  const parsed = validateCreateInput({ widgets: [probe] }, mode)
  if (!parsed.ok) return prefixIssues(parsed.issues, "widgets[0]", path)
  const input = parsed.value.widgets[0]
  if (!input) return [issue(path, "Expected a widget update.")]
  let w = current.w
  let h = current.h
  if (input.w !== undefined && input.h !== undefined) {
    w = input.w
    h = input.h
  }
  if (input.size !== undefined) {
    const semantic = widgetType(current.type).semanticSizes?.[input.size]
    if (!semantic) {
      return [issue(`${path}.size`, "Unknown size preset.", "small, medium, wide, full")]
    }
    if (
      input.w !== undefined &&
      input.h !== undefined &&
      (input.w !== semantic.w || input.h !== semantic.h)
    ) {
      return [issue(`${path}.size`, "Size does not match w and h.")]
    }
    if (input.w === undefined || input.h === undefined) {
      w = semantic.w
      h = semantic.h
    }
  }
  let settings = current.settings
  if (record.settings !== undefined) {
    const settingsResult = validateCreateInput(
      { widgets: [{ type: current.type, settings: record.settings }] },
      mode,
    )
    if (!settingsResult.ok) {
      return prefixIssues(
        settingsResult.issues,
        "widgets[0].settings",
        `${path}.settings`,
      )
    }
    settings = settingsResult.value.widgets[0]?.settings
  }
  const next: Widget = { ...current, w, h }
  if (settings !== undefined) next.settings = settings
  else delete next.settings
  if (working.widgets.some((widget) => widget.id !== next.id && overlaps(next, widget))) {
    return [issue(path, "The new size overlaps another widget.")]
  }
  if (!fits(next)) return [issue(path, "The widgets do not fit on the 12-column grid.")]
  working.widgets[index] = next
  return []
}

function applyRemove(
  working: Working,
  record: Record<string, unknown>,
  path: string,
): ValidationIssue[] {
  if (typeof record.id !== "string") return [issue(`${path}.id`, "Expected a widget id.")]
  if (!working.widgets.some((widget) => widget.id === record.id)) {
    return [issue(`${path}.id`, "Widget was not found.")]
  }
  working.widgets = working.widgets.filter((widget) => widget.id !== record.id)
  return []
}

function applyMove(
  working: Working,
  record: Record<string, unknown>,
  path: string,
): ValidationIssue[] {
  if (typeof record.id !== "string") return [issue(`${path}.id`, "Expected a widget id.")]
  const current = working.widgets.find((widget) => widget.id === record.id)
  if (!current) return [issue(`${path}.id`, "Widget was not found.")]
  const position = readPosition(record.position, `${path}.position`, [])
  if (position === null) {
    return [issue(`${path}.position`, "Position must be top or bottom.", "top, bottom")]
  }
  const after = record.afterWidgetId
  if (after !== undefined) {
    if (typeof after !== "string") {
      return [issue(`${path}.afterWidgetId`, "Expected a widget id.")]
    }
    if (after === current.id) {
      return [issue(`${path}.afterWidgetId`, "A widget cannot move after itself.")]
    }
    const rest = working.widgets.filter((widget) => widget.id !== current.id)
    if (!rest.some((widget) => widget.id === after)) {
      return [issue(`${path}.afterWidgetId`, "Widget was not found.")]
    }
    working.widgets = insertWidgetAt(rest, draftOf(current), { afterWidgetId: after })
    const fit = boardIssue(working.widgets, path)
    return fit ? [fit] : []
  }
  if (record.x !== undefined || record.y !== undefined) {
    if (
      typeof record.x !== "number" ||
      typeof record.y !== "number" ||
      !Number.isInteger(record.x) ||
      !Number.isInteger(record.y)
    ) {
      return [issue(`${path}.x`, "Pass both x and y as integers.")]
    }
    const next: Widget = { ...current, x: record.x, y: record.y }
    if (!fits(next)) {
      return [issue(`${path}.x`, "The widget does not fit on the 12-column grid.")]
    }
    if (
      working.widgets.some((widget) => widget.id !== next.id && overlaps(next, widget))
    ) {
      return [issue(`${path}.x`, "That cell overlaps another widget.")]
    }
    working.widgets = working.widgets.map((widget) =>
      widget.id === next.id ? next : widget,
    )
    return []
  }
  if (position === undefined) {
    return [
      issue(path, "Say where to move the widget.", "x and y, position, or afterWidgetId"),
    ]
  }
  const rest = working.widgets.filter((widget) => widget.id !== current.id)
  working.widgets = insertWidgetAt(rest, draftOf(current), { position })
  const fit = boardIssue(working.widgets, path)
  return fit ? [fit] : []
}

function applyReorder(
  working: Working,
  record: Record<string, unknown>,
  path: string,
): ValidationIssue[] {
  if (!Array.isArray(record.ids)) {
    return [issue(`${path}.ids`, "Expected a list of widget ids.")]
  }
  const known = new Set(working.widgets.map((widget) => widget.id))
  const seen = new Set<string>()
  for (const id of record.ids) {
    if (typeof id !== "string" || !known.has(id)) {
      return [issue(`${path}.ids`, "Every id must belong to a widget on the dashboard.")]
    }
    if (seen.has(id)) return [issue(`${path}.ids`, "Widget id is repeated.")]
    seen.add(id)
  }
  working.widgets = reorderWidgets(working.widgets, record.ids)
  const fit = boardIssue(working.widgets, path)
  return fit ? [fit] : []
}

function applyOne(
  working: Working,
  operation: unknown,
  index: number,
  mode: ValidateMode,
): ValidationIssue[] {
  const path = `operations[${index}]`
  if (!isRecord(operation)) return [issue(path, "Expected an operation object.")]
  if (operation.op === "setTitle") return applySetTitle(working, operation, path)
  if (operation.op === "add") return applyAdd(working, operation, path, mode)
  if (operation.op === "update") return applyUpdate(working, operation, path, mode)
  if (operation.op === "remove") return applyRemove(working, operation, path)
  if (operation.op === "move") return applyMove(working, operation, path)
  if (operation.op === "reorder") return applyReorder(working, operation, path)
  return [
    issue(
      `${path}.op`,
      "Unknown operation.",
      "setTitle, add, update, remove, move, reorder",
    ),
  ]
}

/** Applies every operation or leaves `current` untouched and reports the failing step. */
export function applyPatchOperations(
  current: { title: string; document: DashboardDocument },
  operations: unknown,
  options: { mode: ValidateMode; now?: number },
):
  | { ok: true; title: string; document: DashboardDocument }
  | { ok: false; issues: ValidationIssue[] } {
  if (!Array.isArray(operations)) {
    return {
      ok: false,
      issues: [issue("operations", "Expected a list of operations.")],
    }
  }
  if (operations.length === 0) {
    return {
      ok: false,
      issues: [issue("operations", "Provide at least one operation.")],
    }
  }
  const working: Working = {
    title: current.title,
    widgets: structuredClone(current.document.widgets),
  }
  for (let index = 0; index < operations.length; index += 1) {
    const issues = applyOne(working, operations[index], index, options.mode)
    if (issues.length > 0) return { ok: false, issues }
  }
  return {
    ok: true,
    title: working.title,
    document: {
      version: 1,
      updatedAt: options.now ?? Date.now(),
      widgets: working.widgets,
    },
  }
}
