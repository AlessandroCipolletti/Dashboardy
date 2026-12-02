export const GALLERY_DURATIONS = [5, 10, 20, 30, 45, 60] as const

export type GalleryDuration = (typeof GALLERY_DURATIONS)[number]

export type GallerySlide = {
  assetId: string
}

export type GallerySettings = {
  slides: GallerySlide[]
  index: number
  slideshow: boolean
  duration: GalleryDuration
}

const ASSET_ID = /^file_[A-Za-z0-9_-]+$/

export function gallerySlideUrl(assetId: string): string {
  return `${import.meta.env.BASE_URL}api/files/public/${encodeURIComponent(assetId)}/optimized`
}

export function defaultGallerySettings(): GallerySettings {
  return { slides: [], index: 0, slideshow: false, duration: 5 }
}

function isGalleryDuration(value: unknown): value is GalleryDuration {
  return (
    typeof value === "number" && (GALLERY_DURATIONS as readonly number[]).includes(value)
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function isSlide(value: unknown): value is GallerySlide {
  return (
    isRecord(value) && typeof value.assetId === "string" && ASSET_ID.test(value.assetId)
  )
}

export function isGallerySettings(value: unknown): value is GallerySettings {
  if (!isRecord(value) || !Array.isArray(value.slides)) return false
  if (!value.slides.every(isSlide)) return false
  if (
    typeof value.index !== "number" ||
    !Number.isInteger(value.index) ||
    value.index < 0
  )
    return false
  if (value.slides.length === 0 ? value.index !== 0 : value.index >= value.slides.length)
    return false
  if (typeof value.slideshow !== "boolean" || !isGalleryDuration(value.duration))
    return false
  return true
}

export function gallerySettings(value: unknown): GallerySettings {
  if (!isRecord(value)) return defaultGallerySettings()
  const slides: GallerySlide[] = []
  if (Array.isArray(value.slides)) {
    for (const slide of value.slides) {
      if (!isSlide(slide)) continue
      slides.push({ assetId: slide.assetId })
    }
  }
  let index =
    typeof value.index === "number" && Number.isInteger(value.index) ? value.index : 0
  if (slides.length === 0) index = 0
  else index = Math.min(Math.max(0, index), slides.length - 1)
  return {
    slides,
    index,
    slideshow: value.slideshow === true,
    duration: isGalleryDuration(value.duration) ? value.duration : 5,
  }
}
