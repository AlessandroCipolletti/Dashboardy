import type { GallerySlide } from "../../../shared/document.js"

export {
  GALLERY_DURATIONS,
  defaultGallerySettings,
  gallerySettings,
  isGallerySettings,
  type GalleryDuration,
  type GallerySettings,
  type GallerySlide,
} from "../../../shared/document.js"

export function gallerySlideKey(slide: GallerySlide): string {
  return "url" in slide ? `url:${slide.url}` : `asset:${slide.assetId}`
}

export function galleryAssetUrl(assetId: string): string {
  return `${import.meta.env.BASE_URL}api/files/public/${encodeURIComponent(assetId)}/optimized`
}

export function gallerySlideUrl(slide: GallerySlide): string {
  return "url" in slide ? slide.url : galleryAssetUrl(slide.assetId)
}
