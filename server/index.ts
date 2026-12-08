import http from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { handleNodeRequest } from "filevora/http"
import { createDashboardFiles, createDashboardFilesHandler } from "./files.js"
import { handleLayout } from "./layout-http.js"
import { createPostgresLayoutStore, type PostgresLayoutStore } from "./layout-store.js"
import { postgresUrl } from "./database-url.js"
import { routeRequest } from "./route.js"

export type RunningApi = {
  port: number
  close(): Promise<void>
}

export async function startApi(options?: {
  env?: NodeJS.ProcessEnv
  port?: number
}): Promise<RunningApi> {
  const env = options?.env ?? process.env
  const url = postgresUrl(env)
  const store = createPostgresLayoutStore(url)
  const files = createDashboardFiles(env)
  const filesHandler = createDashboardFilesHandler(files)
  const server = http.createServer((req, res) => {
    handleNodeRequest(
      (request) =>
        routeRequest(request, {
          layout: (incoming) => handleLayout(incoming, store),
          files: filesHandler,
        }),
      req,
      res,
    ).catch(() => {
      if (!res.headersSent) res.statusCode = 500
      res.end()
    })
  })
  const port = await listen(server, options?.port ?? 8080)
  return {
    port,
    close: () => closeApi(server, store, files),
  }
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "0.0.0.0", () => {
      const address = server.address()
      resolve(address && typeof address === "object" ? address.port : port)
    })
  })
}

async function closeApi(
  server: http.Server,
  store: PostgresLayoutStore,
  files: { close(): Promise<void> },
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
  await store.close()
  await files.close()
}

function isDirectRun(): boolean {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(path.resolve(entry)).href
}

if (isDirectRun()) {
  startApi({ port: 8080 })
    .then((api) => {
      process.stdout.write(`listening ${api.port}\n`)
      const stop = () => {
        void api.close().finally(() => process.exit(0))
        setTimeout(() => process.exit(0), 500).unref()
      }
      process.once("SIGTERM", stop)
      process.once("SIGINT", stop)
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "server failed to start"
      process.stderr.write(
        `${message.replace(/postgres(?:ql)?:\/\/\S+/gi, "postgresql://…")}\n`,
      )
      process.exit(1)
    })
}
