import { useRef, useState } from "react"
import {
  importImage,
  searchImages,
  uploadImage,
  waitForDescription,
  waitForImage,
  type SearchHit,
} from "../../files/client"
import {
  galleryAssetUrl,
  gallerySettings,
  gallerySlideKey,
  gallerySlideUrl,
  type GalleryDuration,
  type GallerySettings,
  type GallerySlide,
  GALLERY_DURATIONS,
} from "./settings"

type Pending = {
  id: number
  label: string
  phase: string
  error: string | null
}

function reorder(rows: GallerySlide[], from: number, to: number): GallerySlide[] {
  const next = rows.slice()
  const [row] = next.splice(from, 1)
  if (!row) return rows
  next.splice(to, 0, row)
  return next
}

export function GallerySettingsForm({
  initial,
  onChange,
}: {
  initial: GallerySettings
  onChange: (next: GallerySettings) => void
}) {
  const [slides, setSlides] = useState(initial.slides)
  const [slideshow, setSlideshow] = useState(initial.slideshow)
  const [duration, setDuration] = useState<GalleryDuration>(initial.duration)
  const [url, setUrl] = useState("")
  const [query, setQuery] = useState("")
  const [hits, setHits] = useState<SearchHit[]>([])
  const [pending, setPending] = useState<Pending[]>([])
  const slidesRef = useRef(slides)
  const optionsRef = useRef({
    slideshow: initial.slideshow,
    duration: initial.duration,
    index: initial.index,
  })
  const listRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ pointerId: number; index: number; lastY: number } | null>(null)
  const pendingId = useRef(0)
  const [lifted, setLifted] = useState<number | null>(null)

  const publish = (
    nextSlides: GallerySlide[],
    nextSlideshow = optionsRef.current.slideshow,
    nextDuration = optionsRef.current.duration,
  ) => {
    slidesRef.current = nextSlides
    setSlides(nextSlides)
    onChange(
      gallerySettings({
        slides: nextSlides,
        index: optionsRef.current.index,
        slideshow: nextSlideshow,
        duration: nextDuration,
      }),
    )
  }

  const addSlide = (assetId: string) => {
    const key = gallerySlideKey({ assetId })
    if (slidesRef.current.some((slide) => gallerySlideKey(slide) === key)) return
    publish([...slidesRef.current, { assetId }])
  }

  const track = async (label: string, run: () => Promise<string>) => {
    const id = (pendingId.current += 1)
    setPending((items) => [...items, { id, label, phase: "starting", error: null }])
    const patch = (phase: string, error: string | null) => {
      setPending((items) =>
        items.map((item) => (item.id === id ? { ...item, phase, error } : item)),
      )
    }
    let assetId: string
    try {
      assetId = await run()
      await waitForImage(assetId, (phase) => patch(phase, null))
    } catch (error: unknown) {
      patch(
        "failed",
        error instanceof Error ? error.message : "The image could not be saved.",
      )
      return
    }
    // The image is usable now. The description is a later step the server runs on its own.
    addSlide(assetId)
    try {
      const outcome = await waitForDescription(assetId, () => patch("describing", null))
      if (outcome === "failed") {
        patch("failed", "The image is saved, but its description could not be created.")
        return
      }
    } catch (error: unknown) {
      patch(
        "failed",
        error instanceof Error
          ? `The image is saved. ${error.message}`
          : "The image is saved, but its description could not be read.",
      )
      return
    }
    setPending((items) => items.filter((item) => item.id !== id))
  }

  const onGripMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current
    const list = listRef.current
    if (!drag || drag.pointerId !== event.pointerId || !list) return
    const filled = slidesRef.current.length
    const dy = event.clientY - drag.lastY
    drag.lastY = event.clientY
    const neighbor =
      dy > 4 && drag.index < filled - 1
        ? drag.index + 1
        : dy < -4 && drag.index > 0
          ? drag.index - 1
          : null
    if (neighbor === null) return
    const item = list.querySelector<HTMLElement>(`[data-slide-index="${neighbor}"]`)
    if (!item) return
    const rect = item.getBoundingClientRect()
    const midpoint = rect.top + rect.height / 2
    if (neighbor > drag.index ? event.clientY < midpoint : event.clientY > midpoint)
      return
    const next = reorder(slidesRef.current, drag.index, neighbor)
    drag.index = neighbor
    setLifted(neighbor)
    publish(next)
  }

  const endDrag = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    setLifted(null)
  }

  return (
    <div className="gallery-settings">
      <section className="settings-section">
        <header>
          <h3>Images</h3>
          <p>Upload a file or paste an address. The gallery shows the copy saved here.</p>
        </header>
        <div className="gallery-actions">
          <label className="gallery-upload">
            Upload images
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
              multiple
              onChange={(event) => {
                const files = [...(event.target.files ?? [])]
                event.target.value = ""
                for (const file of files) {
                  void track(file.name || "Upload", () => uploadImage(file))
                }
              }}
            />
          </label>
        </div>
        <form
          className="gallery-import"
          onSubmit={(event) => {
            event.preventDefault()
            const next = url.trim()
            if (!next) return
            setUrl("")
            void track(next, () => importImage(next))
          }}
        >
          <input
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder="Paste an image address"
            aria-label="Image URL"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
          <button type="submit">Add</button>
        </form>
        {pending.length > 0 ? (
          <ul className="gallery-pending">
            {pending.map((item) => (
              <li key={item.id}>
                <span>{item.label}</span>
                <small>{item.error ?? item.phase}</small>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="url-list" ref={listRef}>
          {slides.map((slide, index) => {
            const key = gallerySlideKey(slide)
            const label = "url" in slide ? slide.url : slide.assetId
            return (
              <div
                className={lifted === index ? "url-row is-lifted" : "url-row"}
                data-slide-index={index}
                key={`${key}:${index}`}
              >
                <button
                  type="button"
                  className="url-grip"
                  aria-label={`Reorder image ${index + 1}`}
                  onPointerDown={(event) => {
                    event.preventDefault()
                    event.stopPropagation()
                    event.currentTarget.setPointerCapture(event.pointerId)
                    dragRef.current = {
                      pointerId: event.pointerId,
                      index,
                      lastY: event.clientY,
                    }
                    setLifted(index)
                  }}
                  onPointerMove={onGripMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                >
                  <svg viewBox="0 0 12 16" aria-hidden="true">
                    <circle cx="3.5" cy="3" r="1.15" />
                    <circle cx="8.5" cy="3" r="1.15" />
                    <circle cx="3.5" cy="8" r="1.15" />
                    <circle cx="8.5" cy="8" r="1.15" />
                    <circle cx="3.5" cy="13" r="1.15" />
                    <circle cx="8.5" cy="13" r="1.15" />
                  </svg>
                </button>
                <img src={gallerySlideUrl(slide)} alt="" referrerPolicy="no-referrer" />
                <span className="slide-id" title={label}>
                  {label}
                </span>
                <button
                  type="button"
                  className="slide-remove"
                  aria-label={`Remove image ${index + 1}`}
                  onClick={() =>
                    publish(
                      slidesRef.current.filter((_, itemIndex) => itemIndex !== index),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            )
          })}
        </div>
      </section>
      <section className="settings-section">
        <header>
          <h3>Find</h3>
          <p>Search images already saved in this browser.</p>
        </header>
        <form
          className="gallery-import"
          onSubmit={(event) => {
            event.preventDefault()
            const next = query.trim()
            if (!next) return
            void searchImages(next)
              .then(setHits)
              .catch((error: unknown) => {
                setHits([])
                setPending((items) => [
                  ...items,
                  {
                    id: (pendingId.current += 1),
                    label: next,
                    phase: "failed",
                    error: error instanceof Error ? error.message : "Search failed.",
                  },
                ])
              })
          }}
        >
          <input
            type="search"
            autoComplete="off"
            placeholder="Describe an image"
            aria-label="Search images"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button type="submit">Search</button>
        </form>
        {hits.length > 0 ? (
          <ul className="gallery-hits">
            {hits.map((hit) => (
              <li key={hit.assetId}>
                <img src={galleryAssetUrl(hit.assetId)} alt="" />
                <span>{hit.score.toFixed(2)}</span>
                <button type="button" onClick={() => addSlide(hit.assetId)}>
                  Add
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <section className="settings-section">
        <header>
          <h3>Playback</h3>
          <p>Leave this off to keep one image until you change it.</p>
        </header>
        <div className="settings-card">
          <div className="settings-toggle">
            <span id="slideshow-label">Automatic slideshow</span>
            <button
              type="button"
              className={slideshow ? "switch is-on" : "switch"}
              role="switch"
              aria-checked={slideshow}
              aria-labelledby="slideshow-label"
              onClick={() => {
                const next = !slideshow
                setSlideshow(next)
                optionsRef.current = { ...optionsRef.current, slideshow: next }
                publish(slidesRef.current, next, duration)
              }}
            >
              <span />
            </button>
          </div>
          {slideshow ? (
            <div className="duration-block">
              <p>Each image stays</p>
              <div className="duration-options" role="radiogroup" aria-label="Duration">
                {GALLERY_DURATIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    role="radio"
                    aria-checked={duration === option}
                    className={duration === option ? "is-selected" : ""}
                    onClick={() => {
                      setDuration(option)
                      optionsRef.current = { ...optionsRef.current, duration: option }
                      publish(slidesRef.current, slideshow, option)
                    }}
                  >
                    {option} seconds
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
