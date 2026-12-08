export type RequestHandler = (request: Request) => Promise<Response>

export async function routeRequest(
  request: Request,
  handlers: { layout: RequestHandler; files: RequestHandler },
): Promise<Response> {
  const pathname = new URL(request.url).pathname
  if (pathname === "/api/layout") return handlers.layout(request)
  if (pathname === "/api/files" || pathname.startsWith("/api/files/")) {
    return handlers.files(request)
  }
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  })
}
