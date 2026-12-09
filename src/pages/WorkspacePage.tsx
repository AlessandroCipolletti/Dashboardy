import { useEffect, useState } from "react"
import { apiUrl, pageUrl } from "../api"
import {
  getLocalToken,
  hasLocalToken,
  removeLocalToken,
  setLocalToken,
} from "../persistence/dashboardTokens"
import { AppLink, navigate } from "../router"
import { expiryLabel, relativeTime } from "./time"

type ListedDashboard = {
  id: string
  title: string
  source: "agent" | "ui"
  widgetCount: number
  createdAt: number
  updatedAt: number
  expiresAt: number | null
  publicUrl: string
}

type ListState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; dashboards: ListedDashboard[] }

function isListed(value: unknown): value is ListedDashboard {
  if (typeof value !== "object" || value === null) return false
  const row = value as Record<string, unknown>
  return (
    typeof row.id === "string" &&
    typeof row.title === "string" &&
    (row.source === "agent" || row.source === "ui") &&
    typeof row.widgetCount === "number" &&
    typeof row.createdAt === "number" &&
    typeof row.updatedAt === "number" &&
    (row.expiresAt === null || typeof row.expiresAt === "number") &&
    typeof row.publicUrl === "string"
  )
}

function widgetLabel(count: number): string {
  return count === 1 ? "1 widget" : `${count} widgets`
}

export function WorkspacePage() {
  const [list, setList] = useState<ListState>({ status: "loading" })
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch(apiUrl("/api/v1/dashboards"))
        if (cancelled) return
        if (!response.ok) {
          setList({
            status: "error",
            message: `The dashboard list could not be loaded (${response.status}).`,
          })
          return
        }
        const body: unknown = await response.json()
        if (cancelled) return
        const rows =
          typeof body === "object" && body !== null && "dashboards" in body
            ? (body as { dashboards: unknown }).dashboards
            : null
        if (!Array.isArray(rows) || !rows.every(isListed)) {
          setList({ status: "error", message: "The dashboard list was not valid." })
          return
        }
        const dashboards = [...rows].sort(
          (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
        )
        setList({ status: "ready", dashboards })
      } catch {
        if (!cancelled) {
          setList({ status: "error", message: "The dashboard list could not be loaded." })
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const createDashboard = async () => {
    setCreating(true)
    setNotice(null)
    try {
      const response = await fetch(apiUrl("/api/app/dashboards"), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ widgets: [] }),
      })
      if (!response.ok) {
        setNotice(`A new dashboard could not be created (${response.status}).`)
        return
      }
      const body: unknown = await response.json()
      if (
        typeof body !== "object" ||
        body === null ||
        typeof (body as { id?: unknown }).id !== "string" ||
        typeof (body as { manageToken?: unknown }).manageToken !== "string"
      ) {
        setNotice("A new dashboard could not be created.")
        return
      }
      const created = body as { id: string; manageToken: string }
      setLocalToken(created.id, created.manageToken)
      navigate(`/app/d/${encodeURIComponent(created.id)}`)
    } catch {
      setNotice("A new dashboard could not be created.")
    } finally {
      setCreating(false)
    }
  }

  const copyLink = async (dashboard: ListedDashboard) => {
    const url = pageUrl(`/app/d/${encodeURIComponent(dashboard.id)}`)
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(dashboard.id)
      window.setTimeout(
        () => setCopiedId((current) => (current === dashboard.id ? null : current)),
        1600,
      )
    } catch {
      setNotice("The public link could not be copied.")
    }
  }

  const remove = async (dashboard: ListedDashboard) => {
    const manageToken = getLocalToken(dashboard.id)
    if (!manageToken) return
    const confirmed = window.confirm(
      `Delete "${dashboard.title}"? This cannot be undone.`,
    )
    if (!confirmed) return
    setNotice(null)
    try {
      const response = await fetch(
        apiUrl(`/api/v1/dashboards/${encodeURIComponent(dashboard.id)}`),
        {
          method: "DELETE",
          headers: { authorization: `Bearer ${manageToken}` },
        },
      )
      if (!response.ok) {
        setNotice(`The dashboard could not be deleted (${response.status}).`)
        return
      }
      removeLocalToken(dashboard.id)
      setList((current) =>
        current.status === "ready"
          ? {
              status: "ready",
              dashboards: current.dashboards.filter((item) => item.id !== dashboard.id),
            }
          : current,
      )
    } catch {
      setNotice("The dashboard could not be deleted.")
    }
  }

  return (
    <main className="workspace">
      <header className="workspace-header">
        <div>
          <AppLink className="wordmark" to="/">
            Dashboardy
          </AppLink>
          <h1>Dashboards</h1>
        </div>
        <button
          className="primary-button"
          type="button"
          disabled={creating}
          onClick={() => void createDashboard()}
        >
          {creating ? "Creating…" : "+ New dashboard"}
        </button>
      </header>
      {notice ? <p className="workspace-notice">{notice}</p> : null}
      {list.status === "loading" ? (
        <p className="workspace-status">Loading dashboards…</p>
      ) : null}
      {list.status === "error" ? (
        <div className="workspace-status">
          <p>{list.message}</p>
          <button
            className="text-button"
            type="button"
            onClick={() => {
              setList({ status: "loading" })
              setReloadKey((current) => current + 1)
            }}
          >
            Try again
          </button>
        </div>
      ) : null}
      {list.status === "ready" && list.dashboards.length === 0 ? (
        <p className="workspace-status">
          No dashboards yet. Create one to start editing.
        </p>
      ) : null}
      {list.status === "ready" && list.dashboards.length > 0 ? (
        <ul className="workspace-list">
          {list.dashboards.map((dashboard) => {
            const owned = hasLocalToken(dashboard.id)
            const href = `/app/d/${encodeURIComponent(dashboard.id)}`
            return (
              <li className="workspace-item" key={dashboard.id}>
                <div className="workspace-item-main">
                  <AppLink className="workspace-title" to={href}>
                    {dashboard.title}
                  </AppLink>
                  <div className="workspace-meta">
                    <span className="pill">
                      {dashboard.source === "agent" ? "Agent" : "UI"}
                    </span>
                    <span className={owned ? "pill is-editable" : "pill"}>
                      {owned ? "Editable" : "Read-only"}
                    </span>
                    <span>{widgetLabel(dashboard.widgetCount)}</span>
                    <span>{relativeTime(dashboard.updatedAt)}</span>
                    {dashboard.expiresAt !== null ? (
                      <span className="pill is-expiry">
                        {expiryLabel(dashboard.expiresAt)}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="workspace-actions">
                  <AppLink className="text-button" to={href}>
                    Open
                  </AppLink>
                  <button
                    className="text-button"
                    type="button"
                    onClick={() => void copyLink(dashboard)}
                  >
                    {copiedId === dashboard.id ? "Copied" : "Copy link"}
                  </button>
                  {owned ? (
                    <button
                      className="text-button is-danger"
                      type="button"
                      onClick={() => void remove(dashboard)}
                    >
                      Delete
                    </button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
    </main>
  )
}
