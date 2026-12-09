/* eslint-disable react-refresh/only-export-components -- the router module exports the route helpers and the link together. */
import { useEffect, useState, type MouseEvent, type ReactNode } from "react"

type Route =
  | { page: "landing" }
  | { page: "workspace" }
  | { page: "dashboard"; id: string; urlToken: string | null }
  | { page: "not-found" }

function appBase(): string {
  const base = import.meta.env?.BASE_URL
  return typeof base === "string" && base.length > 0 ? base : "/"
}

/** Pathname with the Vite base removed, always starting with `/` and without a trailing slash. */
export function stripBase(pathname: string): string {
  const base = appBase()
  const prefix = base === "/" ? "" : base.replace(/\/$/, "")
  let path = pathname
  if (prefix !== "" && (path === prefix || path.startsWith(`${prefix}/`))) {
    path = path.slice(prefix.length) || "/"
  }
  if (!path.startsWith("/")) path = `/${path}`
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1)
  return path
}

export function resolveAppPath(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`
  const prefix = appBase() === "/" ? "" : appBase().replace(/\/$/, "")
  return `${prefix}${normalized}`
}

export function parseRoute(pathname: string, search: string): Route {
  const path = stripBase(pathname)
  if (path === "/") return { page: "landing" }
  if (path === "/app") return { page: "workspace" }
  const match = /^\/app\/d\/([^/]+)$/.exec(path)
  if (!match?.[1]) return { page: "not-found" }
  let id: string
  try {
    id = decodeURIComponent(match[1])
  } catch {
    return { page: "not-found" }
  }
  const token = new URLSearchParams(search).get("token")
  return {
    page: "dashboard",
    id,
    urlToken: token !== null && token.length > 0 ? token : null,
  }
}

function currentRoute(): Route {
  return parseRoute(window.location.pathname, window.location.search)
}

export function navigate(path: string): void {
  const href = resolveAppPath(path)
  const here = `${window.location.pathname}${window.location.search}`
  if (here !== href) window.history.pushState(null, "", href)
  window.dispatchEvent(new PopStateEvent("popstate"))
}

export function useRoute(): Route {
  const [route, setRoute] = useState(currentRoute)
  useEffect(() => {
    const sync = () => setRoute(currentRoute())
    window.addEventListener("popstate", sync)
    return () => window.removeEventListener("popstate", sync)
  }, [])
  return route
}

export function AppLink({
  to,
  className,
  children,
}: {
  to: string
  className?: string
  children: ReactNode
}) {
  const follow = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.defaultPrevented) return
    if (event.button !== 0) return
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    navigate(to)
  }
  return (
    <a className={className} href={resolveAppPath(to)} onClick={follow}>
      {children}
    </a>
  )
}
