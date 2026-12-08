import { readClientId } from "./client-id.js"
import { sanitizeDocument } from "./layout-document.js"
import type { LayoutStore } from "./layout-store.js"

const MAX_BODY_BYTES = 1_000_000

class LayoutHttpError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  })
}

export async function handleLayout(
  request: Request,
  store: LayoutStore,
): Promise<Response> {
  try {
    const id = readClientId(request.headers.get("x-client-id"))
    if (id === null) throw new LayoutHttpError(400, "invalid client")
    if (request.method === "GET") return await readLayout(store, id)
    if (request.method === "PUT") return await writeLayout(request, store, id)
    return json({ error: "method not allowed" }, 405)
  } catch (error) {
    if (error instanceof LayoutHttpError)
      return json({ error: error.message }, error.status)
    return json({ error: "server" }, 500)
  }
}

async function readLayout(store: LayoutStore, id: string): Promise<Response> {
  const stored = await store.get(id)
  if (stored === null) throw new LayoutHttpError(404, "not found")
  let document: unknown
  try {
    document = JSON.parse(stored) as unknown
  } catch {
    throw new LayoutHttpError(500, "invalid stored document")
  }
  if (typeof document !== "object" || document === null || Array.isArray(document)) {
    throw new LayoutHttpError(500, "invalid stored document")
  }
  return json({ document }, 200)
}

async function writeLayout(
  request: Request,
  store: LayoutStore,
  id: string,
): Promise<Response> {
  const raw = await request.text()
  if (Buffer.byteLength(raw) > MAX_BODY_BYTES)
    throw new LayoutHttpError(400, "invalid body")
  let body: unknown
  try {
    body = JSON.parse(raw) as unknown
  } catch {
    throw new LayoutHttpError(400, "invalid document")
  }
  const document = sanitizeDocument(
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as { document?: unknown }).document
      : null,
  )
  if (document === null) throw new LayoutHttpError(400, "invalid document")
  let encoded: string
  try {
    encoded = JSON.stringify(document)
  } catch {
    throw new LayoutHttpError(500, "encode failed")
  }
  await store.put(id, encoded, document.updatedAt)
  return json({ ok: true }, 200)
}
