import {
  GALLERY_DURATIONS,
  MAX_GALLERY_SLIDES,
  MAX_TEXT_BYTES,
  MAX_TITLE_LENGTH,
  MAX_URL_BYTES,
  MAX_WIDGETS,
} from "./document.js"
import {
  agentVisibleIds,
  isAllowedSize,
  widgetType,
  type WidgetTypeId,
} from "./widgets.js"

type JsonObject = Record<string, unknown>

type WidgetSchemaEntry = {
  description: string
  sizeConstraints: {
    minW: number
    minH: number
    maxW: number
    maxH: number
    columns: number
    rows: number
    sizeHint: string
  }
  semanticSizes: Record<string, { w: number; h: number }>
  settingsSchema: JsonObject
  example: JsonObject
}

const COLUMNS = 12
const ROWS = 40

function sizeConstraints(id: WidgetTypeId): WidgetSchemaEntry["sizeConstraints"] {
  let minW = COLUMNS
  let minH = ROWS
  let maxW = 0
  let maxH = 0
  for (let w = 1; w <= COLUMNS; w += 1) {
    for (let h = 1; h <= ROWS; h += 1) {
      if (!isAllowedSize(id, w, h)) continue
      if (w < minW) minW = w
      if (h < minH) minH = h
      if (w > maxW) maxW = w
      if (h > maxH) maxH = h
    }
  }
  return {
    minW,
    minH,
    maxW,
    maxH,
    columns: COLUMNS,
    rows: ROWS,
    sizeHint: widgetType(id).sizeHint,
  }
}

function semanticSizes(id: WidgetTypeId): WidgetSchemaEntry["semanticSizes"] {
  const sizes: WidgetSchemaEntry["semanticSizes"] = {}
  for (const [name, size] of Object.entries(widgetType(id).semanticSizes ?? {})) {
    sizes[name] = { w: size.w, h: size.h }
  }
  return sizes
}

function textSettingsSchema(): JsonObject {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      text: {
        type: "string",
        maxLength: MAX_TEXT_BYTES,
        description: `Plain text up to ${MAX_TEXT_BYTES} bytes. Line breaks are kept.`,
      },
    },
  }
}

function gallerySettingsSchema(): JsonObject {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      slides: {
        type: "array",
        maxItems: MAX_GALLERY_SLIDES,
        items: {
          oneOf: [
            {
              type: "object",
              additionalProperties: false,
              required: ["url"],
              properties: {
                url: {
                  type: "string",
                  maxLength: MAX_URL_BYTES,
                  description:
                    "Remote http or https image address. Stored and shown as-is.",
                },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["assetId"],
              properties: {
                assetId: {
                  type: "string",
                  pattern: "^file_[A-Za-z0-9_-]+$",
                  description: "Filevora file id.",
                },
              },
            },
          ],
        },
      },
      index: { type: "integer", minimum: 0 },
      slideshow: { type: "boolean" },
      duration: { type: "integer", enum: [...GALLERY_DURATIONS] },
    },
  }
}

function videoSettingsSchema(): JsonObject {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      url: {
        type: "string",
        maxLength: MAX_URL_BYTES,
        description: "http or https video address, including a YouTube watch URL.",
      },
    },
  }
}

function settingsSchema(id: WidgetTypeId): JsonObject {
  if (id === "text") return textSettingsSchema()
  if (id === "image-gallery") return gallerySettingsSchema()
  return videoSettingsSchema()
}

function exampleFor(id: WidgetTypeId): JsonObject {
  if (id === "text") {
    return { type: "text", settings: { text: "Hello from an agent." } }
  }
  if (id === "image-gallery") {
    return {
      type: "image-gallery",
      size: "medium",
      settings: {
        slides: [{ url: "https://example.com/photo.jpg" }],
        slideshow: false,
        duration: 5,
      },
    }
  }
  return { type: "video", settings: { url: "https://example.com/clip.mp4" } }
}

function widgetInputSchema(id: WidgetTypeId, entry: WidgetSchemaEntry): JsonObject {
  return {
    type: "object",
    additionalProperties: false,
    required: ["type"],
    description: entry.description,
    properties: {
      id: { type: "string", pattern: "^[A-Za-z0-9-]{1,64}$" },
      type: { const: id },
      w: { type: "integer", minimum: entry.sizeConstraints.minW, maximum: COLUMNS },
      h: { type: "integer", minimum: entry.sizeConstraints.minH, maximum: ROWS },
      x: { type: "integer", minimum: 0, maximum: 400 },
      y: { type: "integer", minimum: 0, maximum: 400 },
      size: { enum: ["small", "medium", "wide", "full"] },
      settings: entry.settingsSchema,
    },
  }
}

function widgetEntries(): Record<string, WidgetSchemaEntry> {
  const widgets: Record<string, WidgetSchemaEntry> = {}
  for (const id of agentVisibleIds()) {
    widgets[id] = {
      description: widgetType(id).description,
      sizeConstraints: sizeConstraints(id),
      semanticSizes: semanticSizes(id),
      settingsSchema: settingsSchema(id),
      example: exampleFor(id),
    }
  }
  return widgets
}

/** JSON Schema draft 2020-12 for the agent create and patch payloads. */
export function dashboardJsonSchema(): {
  $schema: string
  $id: string
  title: string
  description: string
  $defs: JsonObject
  properties: { createDashboardInput: JsonObject; patchDashboardInput: JsonObject }
  widgets: Record<string, WidgetSchemaEntry>
} {
  const widgets = widgetEntries()
  const widgetSchemas = Object.entries(widgets).map(([id, entry]) =>
    widgetInputSchema(id as WidgetTypeId, entry),
  )
  const createDashboardInput: JsonObject = {
    type: "object",
    additionalProperties: false,
    required: ["widgets"],
    properties: {
      title: { type: "string", maxLength: MAX_TITLE_LENGTH },
      widgets: { type: "array", maxItems: MAX_WIDGETS, items: { oneOf: widgetSchemas } },
    },
  }
  const patchDashboardInput: JsonObject = {
    type: "object",
    additionalProperties: false,
    required: ["operations"],
    properties: {
      operations: {
        type: "array",
        minItems: 1,
        items: {
          oneOf: [
            {
              type: "object",
              additionalProperties: false,
              required: ["op", "title"],
              properties: {
                op: { const: "setTitle" },
                title: { type: "string", maxLength: MAX_TITLE_LENGTH },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["op", "widget"],
              description:
                "Places the widget after afterWidgetId, or at position (bottom when omitted). Widget x and y are ignored.",
              properties: {
                op: { const: "add" },
                widget: { oneOf: widgetSchemas },
                position: { enum: ["top", "bottom"] },
                afterWidgetId: { type: "string" },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["op", "id"],
              description: "Replaces settings when settings is present.",
              properties: {
                op: { const: "update" },
                id: { type: "string" },
                settings: {},
                w: { type: "integer", minimum: 1, maximum: COLUMNS },
                h: { type: "integer", minimum: 1, maximum: ROWS },
                size: { enum: ["small", "medium", "wide", "full"] },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["op", "id"],
              properties: { op: { const: "remove" }, id: { type: "string" } },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["op", "id"],
              description: "afterWidgetId wins, then x and y, then position.",
              properties: {
                op: { const: "move" },
                id: { type: "string" },
                x: { type: "integer", minimum: 0, maximum: 400 },
                y: { type: "integer", minimum: 0, maximum: 400 },
                position: { enum: ["top", "bottom"] },
                afterWidgetId: { type: "string" },
              },
            },
            {
              type: "object",
              additionalProperties: false,
              required: ["op", "ids"],
              description:
                "Ids omitted from the list stay on the board, after the listed ones.",
              properties: {
                op: { const: "reorder" },
                ids: { type: "array", items: { type: "string" } },
              },
            },
          ],
        },
      },
    },
  }
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: "dashboardy://schema",
    title: "Dashboardy agent API",
    description:
      "Create and update dashboards. Widgets without coordinates are packed on a 12-column grid, and the same document reflows on phones and desktops. Dashboards created through the agent API expire after 7 days.",
    $defs: { createDashboardInput, patchDashboardInput },
    properties: { createDashboardInput, patchDashboardInput },
    widgets,
  }
}
