import {
  agentVisibleIds,
  isAllowedSize,
  isSemanticSize,
  isWidgetTypeId,
  widgetType,
  type SemanticSize,
  type WidgetTypeId,
} from "./widgets.js"

export const MAX_TITLE_LENGTH = 120
export const MAX_WIDGETS = 60
export const MAX_TEXT_BYTES = 20_000
export const MAX_GALLERY_SLIDES = 50
export const MAX_URL_BYTES = 2_048
export const GALLERY_DURATIONS = [5, 10, 20, 30, 45, 60] as const

export type GalleryDuration = (typeof GALLERY_DURATIONS)[number]

export type TextSettings = { text: string }

export type GallerySlide = { assetId: string } | { url: string }

export type GallerySettings = {
  slides: GallerySlide[]
  index: number
  slideshow: boolean
  duration: GalleryDuration
}

export type VideoSettings = { url: string }

export type WidgetSettings = TextSettings | GallerySettings | VideoSettings

export type Widget = {
  id: string
  type: WidgetTypeId
  w: number
  h: number
  x: number
  y: number
  settings?: WidgetSettings
}

export type DashboardDocument = {
  version: 1
  updatedAt: number
  widgets: Widget[]
}

export type AgentWidgetInput = {
  id?: string
  type: WidgetTypeId
  w?: number
  h?: number
  x?: number
  y?: number
  size?: SemanticSize
  settings?: WidgetSettings
}

export type CreateDashboardInput = {
  title: string
  widgets: AgentWidgetInput[]
}

export type ValidationIssue = {
  path: string
  message: string
  expected?: string
}

export type ValidateMode = "agent" | "ui"

type ValidateResult<T> = { ok: true; value: T } | { ok: false; issues: ValidationIssue[] }

const ASSET_ID = /^file_[A-Za-z0-9_-]+$/
const WIDGET_ID = /^[A-Za-z0-9-]+$/

export function byteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export function isSafeHttpUrl(value: string): boolean {
  if (byteLength(value) > MAX_URL_BYTES || value.trim() !== value) return false
  if (!value.startsWith("http://") && !value.startsWith("https://")) return false
  try {
    const url = new URL(value)
    if (url.protocol !== "http:" && url.protocol !== "https:") return false
    if (url.username !== "" || url.password !== "") return false
    return url.hostname !== ""
  } catch {
    return false
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function issue(path: string, message: string, expected?: string): ValidationIssue {
  return expected === undefined ? { path, message } : { path, message, expected }
}

function finiteNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function wholeNumber(value: unknown): number | null {
  const parsed = finiteNumber(value)
  if (parsed === null || !Number.isInteger(parsed)) return null
  return parsed
}

function isGalleryDuration(value: unknown): value is GalleryDuration {
  return (
    typeof value === "number" && (GALLERY_DURATIONS as readonly number[]).includes(value)
  )
}

export function defaultTextSettings(): TextSettings {
  return { text: "" }
}

export function isTextSettings(value: unknown): value is TextSettings {
  return (
    isRecord(value) &&
    typeof value.text === "string" &&
    byteLength(value.text) <= MAX_TEXT_BYTES
  )
}

export function textSettings(value: unknown): TextSettings {
  if (!isTextSettings(value)) return defaultTextSettings()
  return { text: value.text }
}

export function defaultGallerySettings(): GallerySettings {
  return { slides: [], index: 0, slideshow: false, duration: 5 }
}

export function isGallerySlide(value: unknown): value is GallerySlide {
  if (!isRecord(value)) return false
  if (typeof value.url === "string") {
    return isSafeHttpUrl(value.url) && !("assetId" in value)
  }
  return (
    typeof value.assetId === "string" &&
    ASSET_ID.test(value.assetId) &&
    value.assetId.length <= 128 &&
    !("url" in value)
  )
}

export function isGallerySettings(value: unknown): value is GallerySettings {
  if (!isRecord(value) || !Array.isArray(value.slides)) return false
  if (value.slides.length > MAX_GALLERY_SLIDES) return false
  if (!value.slides.every(isGallerySlide)) return false
  if (
    typeof value.index !== "number" ||
    !Number.isInteger(value.index) ||
    value.index < 0
  ) {
    return false
  }
  if (
    value.slides.length === 0 ? value.index !== 0 : value.index >= value.slides.length
  ) {
    return false
  }
  if (typeof value.slideshow !== "boolean" || !isGalleryDuration(value.duration))
    return false
  return true
}

export function gallerySettings(value: unknown): GallerySettings {
  if (!isRecord(value)) return defaultGallerySettings()
  const slides: GallerySlide[] = []
  if (Array.isArray(value.slides)) {
    for (const slide of value.slides) {
      if (!isRecord(slide)) continue
      if (typeof slide.url === "string") {
        const url = slide.url.trim()
        if (isSafeHttpUrl(url)) slides.push({ url })
        continue
      }
      if (
        typeof slide.assetId === "string" &&
        ASSET_ID.test(slide.assetId) &&
        slide.assetId.length <= 128
      ) {
        slides.push({ assetId: slide.assetId })
      }
    }
  }
  const capped = slides.slice(0, MAX_GALLERY_SLIDES)
  let index = wholeNumber(value.index) ?? 0
  if (index < 0) index = 0
  if (capped.length === 0) index = 0
  else index = Math.min(index, capped.length - 1)
  return {
    slides: capped,
    index,
    slideshow: value.slideshow === true,
    duration: isGalleryDuration(value.duration) ? value.duration : 5,
  }
}

export function defaultVideoSettings(): VideoSettings {
  return { url: "" }
}

export function isVideoSettings(value: unknown): value is VideoSettings {
  return (
    isRecord(value) &&
    typeof value.url === "string" &&
    value.url.length <= MAX_URL_BYTES &&
    value.url.trim() === value.url
  )
}

export function videoSettings(value: unknown): VideoSettings {
  if (!isRecord(value) || typeof value.url !== "string") return defaultVideoSettings()
  const url = value.url.trim()
  if (url.length > MAX_URL_BYTES) return defaultVideoSettings()
  return { url }
}

function settingsMatch(type: string, settings: unknown): boolean {
  if (settings === undefined) return true
  if (type === "image-gallery") return isGallerySettings(settings)
  if (type === "video") return isVideoSettings(settings)
  if (type === "text") return isTextSettings(settings)
  return false
}

export function isDocument(value: unknown): value is DashboardDocument {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.widgets))
    return false
  if (typeof value.updatedAt !== "number" || !Number.isFinite(value.updatedAt))
    return false
  return value.widgets.every((widget: unknown) => {
    if (!isRecord(widget)) return false
    return (
      typeof widget.id === "string" &&
      widget.id.length > 0 &&
      widget.id.length <= 64 &&
      typeof widget.type === "string" &&
      isWidgetTypeId(widget.type) &&
      typeof widget.w === "number" &&
      typeof widget.h === "number" &&
      typeof widget.x === "number" &&
      typeof widget.y === "number" &&
      Number.isInteger(widget.w) &&
      Number.isInteger(widget.h) &&
      Number.isInteger(widget.x) &&
      Number.isInteger(widget.y) &&
      widget.w >= 1 &&
      widget.h >= 1 &&
      widget.w <= 80 &&
      widget.h <= 80 &&
      widget.x >= -1 &&
      widget.y >= -1 &&
      widget.x <= 400 &&
      widget.y <= 400 &&
      settingsMatch(widget.type, widget.settings)
    )
  })
}

function readText(
  settings: unknown,
  path: string,
  issues: ValidationIssue[],
): TextSettings | null {
  if (!isRecord(settings)) {
    issues.push(issue(path, "Expected text settings.", "{ text }"))
    return null
  }
  const text = settings.text ?? ""
  if (typeof text !== "string") {
    issues.push(issue(`${path}.text`, "Expected a string."))
    return null
  }
  if (byteLength(text) > MAX_TEXT_BYTES) {
    issues.push(
      issue(
        `${path}.text`,
        `Text is longer than ${MAX_TEXT_BYTES} bytes.`,
        `a string up to ${MAX_TEXT_BYTES} bytes`,
      ),
    )
    return null
  }
  return { text }
}

function readSlide(
  slide: unknown,
  path: string,
  issues: ValidationIssue[],
): GallerySlide | null {
  if (!isRecord(slide)) {
    issues.push(issue(path, "Expected a slide object.", "{ assetId } or { url }"))
    return null
  }
  const hasUrl = "url" in slide && slide.url !== undefined
  const hasAsset = "assetId" in slide && slide.assetId !== undefined
  if (hasUrl && hasAsset) {
    issues.push(issue(path, "A slide takes either assetId or url."))
    return null
  }
  if (hasUrl) {
    if (typeof slide.url !== "string") {
      issues.push(issue(`${path}.url`, "Expected a string URL."))
      return null
    }
    const url = slide.url.trim()
    if (!isSafeHttpUrl(url)) {
      issues.push(
        issue(
          `${path}.url`,
          "Slide URL must be an http or https address.",
          "http(s) URL up to 2048 bytes",
        ),
      )
      return null
    }
    return { url }
  }
  if (
    typeof slide.assetId !== "string" ||
    !ASSET_ID.test(slide.assetId) ||
    slide.assetId.length > 128
  ) {
    issues.push(issue(`${path}.assetId`, "Expected a Filevora file id.", "file_…"))
    return null
  }
  return { assetId: slide.assetId }
}

function readGallery(
  settings: unknown,
  path: string,
  issues: ValidationIssue[],
): GallerySettings | null {
  if (!isRecord(settings)) {
    issues.push(
      issue(path, "Expected gallery settings.", "{ slides, index, slideshow, duration }"),
    )
    return null
  }
  if (settings.slides !== undefined && !Array.isArray(settings.slides)) {
    issues.push(issue(`${path}.slides`, "Expected a list of slides."))
    return null
  }
  const rawSlides = Array.isArray(settings.slides) ? settings.slides : []
  if (rawSlides.length > MAX_GALLERY_SLIDES) {
    issues.push(
      issue(
        `${path}.slides`,
        `A gallery can hold at most ${MAX_GALLERY_SLIDES} slides.`,
        `0 to ${MAX_GALLERY_SLIDES} slides`,
      ),
    )
    return null
  }
  const slides: GallerySlide[] = []
  let failed = false
  rawSlides.forEach((slide, index) => {
    const parsed = readSlide(slide, `${path}.slides[${index}]`, issues)
    if (parsed) slides.push(parsed)
    else failed = true
  })
  if (failed) return null
  let slideshow = false
  if ("slideshow" in settings && settings.slideshow !== undefined) {
    if (typeof settings.slideshow !== "boolean") {
      issues.push(issue(`${path}.slideshow`, "Expected true or false."))
      return null
    }
    slideshow = settings.slideshow
  }
  let duration: GalleryDuration = 5
  if ("duration" in settings && settings.duration !== undefined) {
    if (!isGalleryDuration(settings.duration)) {
      issues.push(
        issue(
          `${path}.duration`,
          "Duration is not one of the allowed values.",
          GALLERY_DURATIONS.join(", "),
        ),
      )
      return null
    }
    duration = settings.duration
  }
  let index = 0
  if ("index" in settings && settings.index !== undefined) {
    const parsed = wholeNumber(settings.index)
    if (parsed === null || parsed < 0) {
      issues.push(issue(`${path}.index`, "Index must be a whole number starting at 0."))
      return null
    }
    index = parsed
  }
  if (slides.length === 0) index = 0
  else if (index >= slides.length) index = slides.length - 1
  return { slides, index, slideshow, duration }
}

function readVideo(
  settings: unknown,
  path: string,
  issues: ValidationIssue[],
): VideoSettings | null {
  if (!isRecord(settings)) {
    issues.push(issue(path, "Expected video settings.", "{ url }"))
    return null
  }
  const raw = settings.url ?? ""
  if (typeof raw !== "string") {
    issues.push(issue(`${path}.url`, "Expected a string."))
    return null
  }
  const url = raw.trim()
  if (url.length === 0) return { url: "" }
  if (byteLength(url) > MAX_URL_BYTES || !isSafeHttpUrl(url)) {
    issues.push(
      issue(
        `${path}.url`,
        "Video address must be an http or https URL up to 2048 bytes.",
        "http(s) URL",
      ),
    )
    return null
  }
  return { url }
}

function readSettings(
  type: WidgetTypeId,
  settings: unknown,
  path: string,
  issues: ValidationIssue[],
): WidgetSettings | undefined | null {
  if (settings === undefined) {
    if (type === "text") return defaultTextSettings()
    if (type === "image-gallery") return defaultGallerySettings()
    if (type === "video") return defaultVideoSettings()
    return undefined
  }
  if (type === "text") return readText(settings, path, issues)
  if (type === "image-gallery") return readGallery(settings, path, issues)
  if (type === "video") return readVideo(settings, path, issues)
  issues.push(issue(path, "This widget does not take settings."))
  return null
}

function readTitle(value: unknown, issues: ValidationIssue[]): string {
  if (value === undefined) return "Untitled dashboard"
  if (typeof value !== "string") {
    issues.push(
      issue(
        "title",
        "Expected a string.",
        `a title up to ${MAX_TITLE_LENGTH} characters`,
      ),
    )
    return "Untitled dashboard"
  }
  const title = value.trim()
  if (title.length === 0) return "Untitled dashboard"
  if (title.length > MAX_TITLE_LENGTH) {
    issues.push(
      issue(
        "title",
        `Title is longer than ${MAX_TITLE_LENGTH} characters.`,
        `1 to ${MAX_TITLE_LENGTH} characters`,
      ),
    )
  }
  return title
}

function readOptionalSize(
  widget: Record<string, unknown>,
  path: string,
  type: WidgetTypeId,
  issues: ValidationIssue[],
): { w?: number; h?: number; size?: SemanticSize } | null {
  const hasW = widget.w !== undefined
  const hasH = widget.h !== undefined
  let w: number | undefined
  let h: number | undefined
  if (hasW !== hasH) {
    issues.push(issue(`${path}.w`, "Pass both w and h, or neither.", "w and h together"))
    return null
  }
  if (hasW && hasH) {
    const width = wholeNumber(widget.w)
    const height = wholeNumber(widget.h)
    if (
      width === null ||
      height === null ||
      !isAllowedSize(type, width, height) ||
      width > 12 ||
      height > 40
    ) {
      issues.push(
        issue(
          `${path}.w`,
          "This width and height are not allowed for the widget.",
          widgetType(type).sizeHint,
        ),
      )
      return null
    }
    w = width
    h = height
  }
  let size: SemanticSize | undefined
  if (widget.size !== undefined) {
    const semantic = widgetType(type).semanticSizes
    if (
      typeof widget.size !== "string" ||
      !isSemanticSize(widget.size) ||
      semantic?.[widget.size] === undefined
    ) {
      issues.push(
        issue(`${path}.size`, "Unknown size preset.", "small, medium, wide, full"),
      )
      return null
    }
    size = widget.size
  }
  return { w, h, size }
}

function readOptionalSpot(
  widget: Record<string, unknown>,
  path: string,
  issues: ValidationIssue[],
): { x?: number; y?: number } | null {
  if (widget.x === undefined && widget.y === undefined) return {}
  if (widget.x === undefined || widget.y === undefined) {
    issues.push(issue(`${path}.x`, "Pass both x and y, or neither."))
    return null
  }
  const x = wholeNumber(widget.x)
  const y = wholeNumber(widget.y)
  if (x === null || y === null || x < -1 || y < -1 || x > 400 || y > 400) {
    issues.push(issue(`${path}.x`, "Expected integer coordinates from -1 to 400."))
    return null
  }
  return { x, y }
}

function readId(
  value: unknown,
  path: string,
  ids: Set<string>,
  issues: ValidationIssue[],
  required: boolean,
): string | undefined | null {
  if (value === undefined && !required) return undefined
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > 64 ||
    !WIDGET_ID.test(value)
  ) {
    issues.push(
      issue(path, "Widget id must be 1–64 letters, digits, or hyphens.", "a short id"),
    )
    return null
  }
  if (ids.has(value)) {
    issues.push(issue(path, "Widget id is already used."))
    return null
  }
  ids.add(value)
  return value
}

function rejectHiddenType(
  type: WidgetTypeId,
  path: string,
  mode: ValidateMode,
  issues: ValidationIssue[],
): boolean {
  if (mode !== "agent" || widgetType(type).agentVisible) return false
  issues.push(
    issue(
      path,
      `Widget type "${type}" is not available to agents.`,
      agentVisibleIds().join(", "),
    ),
  )
  return true
}

export function validateCreateInput(
  value: unknown,
  mode: ValidateMode,
): ValidateResult<CreateDashboardInput> {
  if (!isRecord(value)) {
    return {
      ok: false,
      issues: [issue("", "Expected an object.", "{ title?, widgets }")],
    }
  }
  const issues: ValidationIssue[] = []
  const title = readTitle(value.title, issues)
  if (!Array.isArray(value.widgets)) {
    issues.push(issue("widgets", "Expected a list of widgets."))
    return { ok: false, issues }
  }
  if (value.widgets.length > MAX_WIDGETS) {
    issues.push(
      issue(
        "widgets",
        `A dashboard can hold at most ${MAX_WIDGETS} widgets.`,
        `0 to ${MAX_WIDGETS} widgets`,
      ),
    )
    return { ok: false, issues }
  }
  const ids = new Set<string>()
  const widgets: AgentWidgetInput[] = []
  value.widgets.forEach((widget, index) => {
    const path = `widgets[${index}]`
    if (!isRecord(widget)) {
      issues.push(issue(path, "Expected a widget object."))
      return
    }
    if (typeof widget.type !== "string" || !isWidgetTypeId(widget.type)) {
      issues.push(
        issue(`${path}.type`, "Unknown widget type.", agentVisibleIds().join(", ")),
      )
      return
    }
    if (rejectHiddenType(widget.type, `${path}.type`, mode, issues)) return
    const before = issues.length
    const id = readId(widget.id, `${path}.id`, ids, issues, false)
    const size = readOptionalSize(widget, path, widget.type, issues)
    const spot = readOptionalSpot(widget, path, issues)
    const settings = readSettings(
      widget.type,
      widget.settings,
      `${path}.settings`,
      issues,
    )
    if (issues.length !== before || id === null || !size || !spot || settings === null)
      return
    const next: AgentWidgetInput = { type: widget.type }
    if (id !== undefined) next.id = id
    if (size.w !== undefined && size.h !== undefined) {
      next.w = size.w
      next.h = size.h
    }
    if (size.size) next.size = size.size
    if (spot.x !== undefined && spot.y !== undefined) {
      next.x = spot.x
      next.y = spot.y
    }
    if (settings !== undefined) next.settings = settings
    widgets.push(next)
  })
  if (issues.length > 0) return { ok: false, issues }
  return { ok: true, value: { title, widgets } }
}

function readRequiredCell(
  value: unknown,
  path: string,
  min: number,
  max: number,
  issues: ValidationIssue[],
): number | null {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < min ||
    value > max
  ) {
    issues.push(issue(path, `Expected an integer from ${min} to ${max}.`))
    return null
  }
  return value
}

export function validateDocument(
  value: unknown,
  mode: ValidateMode,
): ValidateResult<DashboardDocument> {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.widgets)) {
    return {
      ok: false,
      issues: [
        issue(
          "",
          "Expected a version 1 dashboard document.",
          "{ version: 1, updatedAt, widgets }",
        ),
      ],
    }
  }
  const issues: ValidationIssue[] = []
  if (typeof value.updatedAt !== "number" || !Number.isFinite(value.updatedAt)) {
    issues.push(issue("updatedAt", "Expected a timestamp in milliseconds."))
  }
  if (value.widgets.length > MAX_WIDGETS) {
    issues.push(issue("widgets", `A dashboard can hold at most ${MAX_WIDGETS} widgets.`))
    return { ok: false, issues }
  }
  const ids = new Set<string>()
  const widgets: Widget[] = []
  value.widgets.forEach((widget, index) => {
    const path = `widgets[${index}]`
    if (!isRecord(widget)) {
      issues.push(issue(path, "Expected a widget object."))
      return
    }
    if (typeof widget.type !== "string" || !isWidgetTypeId(widget.type)) {
      issues.push(
        issue(`${path}.type`, "Unknown widget type.", agentVisibleIds().join(", ")),
      )
      return
    }
    if (rejectHiddenType(widget.type, `${path}.type`, mode, issues)) return
    const before = issues.length
    const id = readId(widget.id, `${path}.id`, ids, issues, true)
    const w = readRequiredCell(widget.w, `${path}.w`, 1, 80, issues)
    const h = readRequiredCell(widget.h, `${path}.h`, 1, 80, issues)
    const x = readRequiredCell(widget.x, `${path}.x`, -1, 400, issues)
    const y = readRequiredCell(widget.y, `${path}.y`, -1, 400, issues)
    if (w !== null && h !== null && !isAllowedSize(widget.type, w, h)) {
      issues.push(
        issue(
          `${path}.w`,
          "This width and height are not allowed for the widget.",
          widgetType(widget.type).sizeHint,
        ),
      )
    }
    const settings = readSettings(
      widget.type,
      widget.settings,
      `${path}.settings`,
      issues,
    )
    if (
      issues.length !== before ||
      id === null ||
      id === undefined ||
      w === null ||
      h === null ||
      x === null ||
      y === null ||
      settings === null
    ) {
      return
    }
    const next: Widget = { id, type: widget.type, w, h, x, y }
    if (settings !== undefined) next.settings = settings
    widgets.push(next)
  })
  if (issues.length > 0 || typeof value.updatedAt !== "number")
    return { ok: false, issues }
  return { ok: true, value: { version: 1, updatedAt: value.updatedAt, widgets } }
}

function sanitizeSlide(slide: unknown): GallerySlide | null {
  if (!isRecord(slide)) return null
  if ("url" in slide && slide.url !== undefined) {
    if (typeof slide.url !== "string") return null
    const url = slide.url.trim()
    if (!isSafeHttpUrl(url)) return null
    return { url }
  }
  if (typeof slide.assetId !== "string") return null
  if (!ASSET_ID.test(slide.assetId) || slide.assetId.length > 128) return null
  return { assetId: slide.assetId }
}

function sanitizeGallerySettings(settings: unknown): GallerySettings | null {
  if (!isRecord(settings)) return null
  const rawSlides = settings.slides ?? []
  if (!Array.isArray(rawSlides) || rawSlides.length > MAX_GALLERY_SLIDES) return null
  const slides: GallerySlide[] = []
  for (const slide of rawSlides) {
    const parsed = sanitizeSlide(slide)
    if (!parsed) return null
    slides.push(parsed)
  }
  const index = wholeNumber(settings.index ?? 0)
  if (index === null || index < 0) return null
  const clamped =
    slides.length === 0 ? 0 : index >= slides.length ? slides.length - 1 : index
  let slideshow = false
  if ("slideshow" in settings) {
    if (typeof settings.slideshow !== "boolean") return null
    slideshow = settings.slideshow
  }
  const duration = wholeNumber(settings.duration ?? 5)
  if (duration === null || !isGalleryDuration(duration)) return null
  return { slides, index: clamped, slideshow, duration }
}

function sanitizeVideoSettings(settings: unknown): VideoSettings | null {
  if (!isRecord(settings)) return null
  const raw = settings.url ?? ""
  if (typeof raw !== "string") return null
  const url = raw.trim()
  if (byteLength(url) > MAX_URL_BYTES) return null
  return { url }
}

function sanitizeTextSettings(settings: unknown): TextSettings | null {
  if (settings === undefined) return { text: "" }
  if (!isRecord(settings)) return null
  const text = settings.text ?? ""
  if (typeof text !== "string" || byteLength(text) > MAX_TEXT_BYTES) return null
  return { text }
}

export function sanitizeDocument(document: unknown): DashboardDocument | null {
  if (!isRecord(document) || document.version !== 1 || !Array.isArray(document.widgets)) {
    return null
  }
  const updatedAt = finiteNumber(document.updatedAt)
  if (updatedAt === null) return null
  const widgets: Widget[] = []
  for (const widget of document.widgets) {
    if (!isRecord(widget)) return null
    const id = widget.id
    const type = widget.type
    const width = finiteNumber(widget.w)
    const height = finiteNumber(widget.h)
    if (
      typeof id !== "string" ||
      id.length < 1 ||
      id.length > 64 ||
      !WIDGET_ID.test(id)
    ) {
      return null
    }
    if (typeof type !== "string" || !isWidgetTypeId(type)) return null
    if (width === null || height === null) return null
    const w = Math.trunc(width)
    const h = Math.trunc(height)
    const x = finiteNumber(widget.x)
    const y = finiteNumber(widget.y)
    const storedX = x === null ? -1 : Math.trunc(x)
    const storedY = y === null ? -1 : Math.trunc(y)
    if (w < 1 || h < 1 || w > 80 || h > 80) return null
    if (storedX < -1 || storedY < -1 || storedX > 400 || storedY > 400) return null
    const stored: Widget = { id, type, w, h, x: storedX, y: storedY }
    if (type === "image-gallery") {
      const settings = sanitizeGallerySettings(
        widget.settings ?? { slides: [], index: 0, slideshow: false, duration: 5 },
      )
      if (settings === null) return null
      stored.settings = settings
    }
    if (type === "video") {
      const settings = sanitizeVideoSettings(widget.settings ?? { url: "" })
      if (settings === null) return null
      stored.settings = settings
    }
    if (type === "text") {
      const settings = sanitizeTextSettings(widget.settings)
      if (settings === null) return null
      stored.settings = settings
    }
    widgets.push(stored)
  }
  return { version: 1, updatedAt: Math.trunc(updatedAt), widgets }
}
