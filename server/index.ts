import http from "node:http"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { handleNodeRequest } from "filevora/http"
import { postgresUrl } from "./database-url.js"
import { createDashboardHandler } from "./dashboard-http.js"
import { createDashboardService, resolvePublicOrigin } from "./dashboard-service.js"
import {
  createPostgresDashboardStore,
  type PostgresDashboardStore,
} from "./dashboard-store.js"
import { createDiscoveryHandler } from "./discovery.js"
import { createDashboardFiles, createDashboardFilesHandler } from "./files.js"
import { handleLayout } from "./layout-http.js"
import { createPostgresLayoutStore, type PostgresLayoutStore } from "./layout-store.js"
import { createMcpHandler } from "./mcp.js"
import { clientAddress, createCreateRateLimiter } from "./rate-limit.js"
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
  const dashboards = createPostgresDashboardStore(url)
  const service = createDashboardService(dashboards)
  const rateLimit = createCreateRateLimiter(env)
  const dashboardHttp = createDashboardHandler({ service, rateLimit, env })
  const mcp = createMcpHandler({
    service,
    resolveOrigin: (request) => resolvePublicOrigin(request, env),
    checkCreateRateLimit: (request) => rateLimit.check(clientAddress(request)),
  })
  const discovery = createDiscoveryHandler(env)
  const files = createDashboardFiles(env)
  const filesHandler = createDashboardFilesHandler(files)
  const purgeTimer = setInterval(
    () => {
      void dashboards.purgeExpired(Date.now()).catch(() => undefined)
    },
    60 * 60 * 1000,
  )
  purgeTimer.unref()
  const server = http.createServer((req, res) => {
    if (req.headers["x-forwarded-for"] === undefined && req.socket.remoteAddress) {
      req.headers["x-forwarded-for"] = req.socket.remoteAddress
    }
    handleNodeRequest(
      (request) =>
        routeRequest(request, {
          layout: (incoming) => handleLayout(incoming, store),
          files: filesHandler,
          dashboards: dashboardHttp,
          discovery,
          mcp,
        }),
      req,
      res,
    ).catch(() => {
      if (!res.headersSent) res.statusCode = 500
      res.end()
    })
  })
  try {
    const port = await listen(server, options?.port ?? 8080)
    return {
      port,
      close: () => closeApi(server, store, dashboards, files, purgeTimer),
    }
  } catch (error) {
    clearInterval(purgeTimer)
    await store.close().catch(() => undefined)
    await dashboards.close().catch(() => undefined)
    await files.close().catch(() => undefined)
    throw error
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
  dashboards: PostgresDashboardStore,
  files: { close(): Promise<void> },
  purgeTimer: ReturnType<typeof setInterval>,
): Promise<void> {
  clearInterval(purgeTimer)
  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()))
  })
  await store.close()
  await dashboards.close()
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
