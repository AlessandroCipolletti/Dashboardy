import { clientId } from "../persistence/clientId"

const IMAGE_PRESET = "web-optimized"
const POLL_MS = 1000
const WAIT_MS = 180_000

type SessionResponse = {
  id: string
  assetId: string
  partSize: number
  partCount: number
  partUrls?: Record<string, string>
}

type ProgressSnapshot = {
  state?: string
  terminal?: boolean
  phase?: string
  errorCode?: string
  versions?: Record<string, { url?: string }>
  /** Present only when the server decided this asset gets a description. */
  description?: { status?: string; terminal?: boolean; errorCode?: string }
}

/** How a description ended. "none" means the server did not ask for one. */
type DescriptionOutcome = "none" | "done" | "failed"

export type SearchHit = {
  assetId: string
  score: number
}

class FilesError extends Error {
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = "FilesError"
    this.code = code
  }
}

function filesRoot(): string {
  return `${import.meta.env.BASE_URL}api/files`
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

async function filesFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const headers = new Headers(init.headers)
  headers.set("X-Client-Id", clientId())
  const response = await fetch(`${filesRoot()}${path}`, { ...init, headers })
  const text = await response.text()
  let body: unknown = null
  if (text !== "") {
    try {
      body = JSON.parse(text) as unknown
    } catch {
      throw new FilesError("REQUEST_FAILED", `File request failed (${response.status})`)
    }
  }
  if (!response.ok) {
    const code =
      isRecord(body) && typeof body.code === "string" ? body.code : "REQUEST_FAILED"
    const message =
      isRecord(body) && typeof body.message === "string"
        ? body.message
        : `File request failed (${response.status})`
    throw new FilesError(code, message)
  }
  return body
}

function assetIdFrom(body: unknown): string {
  if (!isRecord(body))
    throw new FilesError("INVALID_CONFIG", "The file response had no asset id.")
  const nested = isRecord(body.file) ? body.file : body
  const id = nested.id ?? nested.assetId
  if (typeof id !== "string" || id === "") {
    throw new FilesError("INVALID_CONFIG", "The file response had no asset id.")
  }
  return id
}

async function putSignedPart(url: string, body: Blob): Promise<string> {
  const response = await fetch(url, { method: "PUT", body })
  const etag = response.headers.get("ETag")
  if (!response.ok || etag === null || etag === "") {
    throw new FilesError(
      "UPLOAD_PART_MISSING",
      "The signed upload URL did not accept the part. The browser must be able to reach it and read the ETag header.",
    )
  }
  return etag
}

async function putApiPart(sessionId: string, part: number, body: Blob): Promise<string> {
  const result = await filesFetch(
    `/sessions/${encodeURIComponent(sessionId)}/parts/${part}`,
    { method: "PUT", body },
  )
  if (!isRecord(result) || typeof result.etag !== "string" || result.etag === "") {
    throw new FilesError("UPLOAD_PART_MISSING", "The upload part did not return an ETag.")
  }
  return result.etag
}

export async function uploadImage(file: File): Promise<string> {
  const created = (await filesFetch("/sessions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      filename: file.name || "image",
      mimeType: file.type || "application/octet-stream",
      bytes: file.size,
      preset: IMAGE_PRESET,
      visibility: "public",
    }),
  })) as SessionResponse
  if (
    created.id === "" ||
    !Number.isInteger(created.partCount) ||
    created.partCount < 1 ||
    !Number.isInteger(created.partSize) ||
    created.partSize < 1
  ) {
    throw new FilesError("INVALID_CONFIG", "The upload session response was incomplete.")
  }
  const parts: { partNumber: number; etag: string }[] = []
  for (let part = 1; part <= created.partCount; part += 1) {
    const start = (part - 1) * created.partSize
    const slice = file.slice(start, Math.min(start + created.partSize, file.size))
    const signed = created.partUrls?.[String(part)]
    const etag = signed
      ? await putSignedPart(signed, slice)
      : await putApiPart(created.id, part, slice)
    parts.push({ partNumber: part, etag })
  }
  const completed = await filesFetch(
    `/sessions/${encodeURIComponent(created.id)}/complete`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parts }),
    },
  )
  return assetIdFrom(completed)
}

export async function importImage(url: string): Promise<string> {
  const created = await filesFetch("/assets/from-url", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      url,
      preset: IMAGE_PRESET,
      visibility: "public",
    }),
  })
  return assetIdFrom(created)
}

function optimizedReady(snapshot: ProgressSnapshot): boolean {
  return Boolean(snapshot.versions && snapshot.versions.optimized)
}

async function readProgress(assetId: string): Promise<ProgressSnapshot> {
  return (await filesFetch(`/files/${encodeURIComponent(assetId)}/progress?format=json`, {
    headers: { Accept: "application/json" },
  })) as ProgressSnapshot
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms))

/**
 * Waits for the description the server decided to create. The server reports it in the same
 * progress feed as processing, so there is nothing to request here. Resolves "none" when the
 * server did not ask for a description for this asset.
 */
export async function waitForDescription(
  assetId: string,
  onPending?: () => void,
): Promise<DescriptionOutcome> {
  const started = Date.now()
  for (;;) {
    const { description } = await readProgress(assetId)
    if (!description) return "none"
    if (description.terminal) return description.status === "done" ? "done" : "failed"
    onPending?.()
    if (Date.now() - started > WAIT_MS) {
      throw new FilesError("DESCRIPTION_TIMEOUT", "The description is taking too long.")
    }
    await sleep(POLL_MS)
  }
}

export async function waitForImage(
  assetId: string,
  onPhase?: (phase: string) => void,
): Promise<void> {
  const started = Date.now()
  for (;;) {
    const snapshot = await readProgress(assetId)
    onPhase?.(snapshot.phase ?? snapshot.state ?? "processing")
    const state = snapshot.state ?? ""
    if (snapshot.terminal && (state === "failed" || state === "quarantined")) {
      throw new FilesError(
        snapshot.errorCode ?? "PROCESSING_FAILED",
        "The image could not be processed.",
      )
    }
    if (
      snapshot.terminal &&
      (state === "ready" || state === "partially_ready" || state === "completed") &&
      optimizedReady(snapshot)
    ) {
      return
    }
    if (
      snapshot.terminal &&
      (state === "ready" || state === "partially_ready" || state === "completed") &&
      !optimizedReady(snapshot)
    ) {
      throw new FilesError("PROCESSING_FAILED", "The processed image is missing.")
    }
    if (Date.now() - started > WAIT_MS) {
      throw new FilesError("PROCESSING_TIMEOUT", "The image is still processing.")
    }
    await sleep(POLL_MS)
  }
}

export async function searchImages(query: string): Promise<SearchHit[]> {
  const body = await filesFetch("/files/semantic-search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, limit: 20 }),
  })
  if (!isRecord(body) || !Array.isArray(body.items)) return []
  const hits: SearchHit[] = []
  for (const item of body.items) {
    if (!isRecord(item) || !isRecord(item.file) || typeof item.file.id !== "string")
      continue
    const score = typeof item.score === "number" ? item.score : 0
    hits.push({ assetId: item.file.id, score })
  }
  return hits
}
