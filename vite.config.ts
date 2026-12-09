import { defineConfig, loadEnv, type ProxyOptions } from "vite"
import react from "@vitejs/plugin-react"

function appBase(mode: string): string {
  const fileEnv = loadEnv(mode, process.cwd(), "")
  const value = process.env.APP_BASE_PATH || fileEnv.APP_BASE_PATH || "/"
  const withLeading = value.startsWith("/") ? value : `/${value}`
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`
}

function apiProxy(base: string): Record<string, ProxyOptions> {
  const mount = base === "/" ? "" : base.slice(0, -1)
  const target = process.env.API_PROXY_TARGET || "http://127.0.0.1:8080"
  const rewrite = (path: string) => (mount ? path.slice(mount.length) || "/" : path)
  const proxy: Record<string, ProxyOptions> = {}
  for (const path of ["/api", "/mcp", "/llms.txt"]) {
    proxy[`${mount}${path}`] = { target, changeOrigin: true, rewrite }
  }
  return proxy
}

export default defineConfig(({ mode }) => {
  const base = appBase(mode)
  return {
    base,
    plugins: [react()],
    optimizeDeps: { exclude: ["filevora"] },
    server: {
      proxy: apiProxy(base),
      watch: { usePolling: process.env.CHOKIDAR_USEPOLLING === "true" },
    },
    preview: { proxy: apiProxy(base) },
  }
})
