import { resolveAppPath } from "./router"

export function apiUrl(path: string): string {
  const suffix = path.startsWith("/") ? path : `/${path}`
  return resolveAppPath(suffix)
}

export function pageUrl(path: string): string {
  return `${window.location.origin}${resolveAppPath(path)}`
}
