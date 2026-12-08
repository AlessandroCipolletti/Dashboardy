const WIDGET_TYPES = [
  "compact",
  "wide",
  "free",
  "horizontal",
  "vertical",
  "square",
  "band",
  "block",
  "tower",
  "poster",
  "panorama",
  "banner",
  "image-gallery",
  "video",
] as const

const GALLERY_DURATIONS = [5, 10, 20, 30, 45, 60] as const

const ASSET_ID = /^file_[A-Za-z0-9_-]+$/
const WIDGET_ID = /^[A-Za-z0-9-]+$/

type GallerySettings = {
  slides: { assetId: string }[]
  index: number
  slideshow: boolean
  duration: (typeof GALLERY_DURATIONS)[number]
}

type VideoSettings = {
  url: string
}

type LayoutWidget = {
  id: string
  type: (typeof WIDGET_TYPES)[number]
  w: number
  h: number
  x: number
  y: number
  settings?: GallerySettings | VideoSettings
}

type LayoutDocument = {
  version: 1
  updatedAt: number
  widgets: LayoutWidget[]
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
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

function sanitizeGallerySettings(settings: unknown): GallerySettings | null {
  if (!isRecord(settings)) return null
  const rawSlides = settings.slides ?? []
  if (!Array.isArray(rawSlides)) return null
  const slides: { assetId: string }[] = []
  for (const slide of rawSlides) {
    if (!isRecord(slide) || typeof slide.assetId !== "string") return null
    if (!ASSET_ID.test(slide.assetId) || slide.assetId.length > 128) return null
    slides.push({ assetId: slide.assetId })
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
  if (duration === null || !GALLERY_DURATIONS.some((item) => item === duration))
    return null
  return {
    slides,
    index: clamped,
    slideshow,
    duration: duration as GallerySettings["duration"],
  }
}

function sanitizeVideoSettings(settings: unknown): VideoSettings | null {
  if (!isRecord(settings)) return null
  const raw = settings.url ?? ""
  if (typeof raw !== "string") return null
  const url = raw.trim()
  if (Buffer.byteLength(url) > 2048) return null
  return { url }
}

export function sanitizeDocument(document: unknown): LayoutDocument | null {
  if (!isRecord(document) || document.version !== 1 || !Array.isArray(document.widgets)) {
    return null
  }
  const updatedAt = finiteNumber(document.updatedAt)
  if (updatedAt === null) return null
  const widgets: LayoutWidget[] = []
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
    if (typeof type !== "string" || !WIDGET_TYPES.some((item) => item === type))
      return null
    if (width === null || height === null) return null
    const w = Math.trunc(width)
    const h = Math.trunc(height)
    const x = finiteNumber(widget.x)
    const y = finiteNumber(widget.y)
    const storedX = x === null ? -1 : Math.trunc(x)
    const storedY = y === null ? -1 : Math.trunc(y)
    if (w < 1 || h < 1 || w > 80 || h > 80) return null
    if (storedX < -1 || storedY < -1 || storedX > 400 || storedY > 400) return null
    const stored: LayoutWidget = {
      id,
      type: type as LayoutWidget["type"],
      w,
      h,
      x: storedX,
      y: storedY,
    }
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
    widgets.push(stored)
  }
  return { version: 1, updatedAt: Math.trunc(updatedAt), widgets }
}
