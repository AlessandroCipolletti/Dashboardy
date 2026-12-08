import { createFilesHandler } from "filevora/http"
import { createFiles, type Files } from "filevora/server"
import { readClientId } from "./client-id.js"
import { postgresUrl } from "./database-url.js"

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"]

export function createDashboardFiles(env: NodeJS.ProcessEnv): Files {
  return createFiles({ metadata: { url: postgresUrl(env) } }, env)
}

export function createDashboardFilesHandler(
  files: Files,
): (request: Request) => Promise<Response> {
  return createFilesHandler({
    files,
    basePath: "/api/files",
    health: true,
    async authenticate(request) {
      const id = readClientId(request.headers.get("x-client-id"))
      if (id === null) return null
      return { id, tenantId: id }
    },
    async authorize() {
      return true
    },
    async policy() {
      return { allowedMimeTypes: IMAGE_TYPES }
    },
  })
}
