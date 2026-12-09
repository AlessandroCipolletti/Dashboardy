import { existsSync } from "node:fs"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"

const MIME: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
}

type StaticHandler = (request: Request) => Promise<Response | null>

/** Serves `dist/` when a production build is present. Returns null in Vite dev. */
export function createStaticHandler(dir?: string): StaticHandler | null {
  const root = path.resolve(dir ?? process.env.STATIC_DIR ?? "dist")
  const indexPath = path.join(root, "index.html")
  if (!existsSync(indexPath)) return null
  return (request) => serve(request, root, indexPath)
}

async function serve(
  request: Request,
  root: string,
  indexPath: string,
): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null
  const pathname = new URL(request.url).pathname
  if (isApiPath(pathname)) return null
  const filePath = resolveInside(root, pathname)
  if (!filePath) return notFound()
  const info = await stat(filePath).catch(() => null)
  if (info?.isFile()) {
    const body = await readFile(filePath)
    return fileResponse(request, pathname, filePath, body)
  }
  if (isSpaPath(pathname)) return htmlDocument(request, await readFile(indexPath))
  return null
}

function isApiPath(pathname: string): boolean {
  return (
    pathname === "/api" ||
    pathname.startsWith("/api/") ||
    pathname === "/mcp" ||
    pathname.startsWith("/mcp/") ||
    pathname === "/llms.txt"
  )
}

function isSpaPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/app" ||
    pathname === "/app/d" ||
    pathname.startsWith("/app/d/")
  )
}

function resolveInside(root: string, urlPath: string): string | null {
  let decoded = urlPath
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes("\0")) return null
  const relative = decoded.replace(/^\/+/, "")
  if (relative.split(/[/\\]/).includes("..")) return null
  const resolved = path.resolve(root, relative)
  const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`
  if (resolved !== root && !resolved.startsWith(prefix)) return null
  return resolved
}

function fileResponse(
  request: Request,
  pathname: string,
  filePath: string,
  body: Buffer,
): Response {
  const extension = path.extname(filePath).toLowerCase()
  const headers: Record<string, string> = {
    "content-type": MIME[extension] ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
  }
  if (pathname.startsWith("/assets/")) {
    headers["cache-control"] = "public, max-age=31536000, immutable"
  }
  if (extension === ".html") {
    headers["cache-control"] = "no-cache"
    headers["referrer-policy"] = "no-referrer"
  }
  return new Response(request.method === "HEAD" ? null : new Uint8Array(body), {
    status: 200,
    headers,
  })
}

function htmlDocument(request: Request, body: Buffer): Response {
  return new Response(request.method === "HEAD" ? null : new Uint8Array(body), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-cache",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  })
}

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  })
}
