export type RequestHandler = (request: Request) => Promise<Response>

export async function routeRequest(
  request: Request,
  handlers: {
    layout: RequestHandler
    files: RequestHandler
    dashboards: RequestHandler
    discovery: RequestHandler
  },
): Promise<Response> {
  const pathname = new URL(request.url).pathname
  if (pathname === "/api/layout") return handlers.layout(request)
  if (pathname === "/api/files" || pathname.startsWith("/api/files/")) {
    return handlers.files(request)
  }
  if (
    pathname === "/api/health" ||
    pathname === "/api/app/dashboards" ||
    pathname === "/api/v1/dashboards" ||
    pathname.startsWith("/api/v1/dashboards/")
  ) {
    return handlers.dashboards(request)
  }
  if (pathname === "/api/v1/schema" || pathname === "/llms.txt") {
    return handlers.discovery(request)
  }
  if (pathname === "/mcp" && request.method === "OPTIONS") {
    return handlers.discovery(request)
  }
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8" },
  })
}
