import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react"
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

/** Owner open URL includes ?token= from localStorage. Plain id stays the public link. */
function dashboardHref(id: string): string {
  const base = `/app/d/${encodeURIComponent(id)}`
  const token = getLocalToken(id)
  return token ? `${base}?token=${encodeURIComponent(token)}` : base
}

function capitalizeTitle(value: string): string {
  if (value.length === 0) return value
  return value.charAt(0).toLocaleUpperCase() + value.slice(1)
}

function focusedTitleInput(): HTMLInputElement | null {
  const active = document.activeElement
  if (
    active instanceof HTMLInputElement &&
    active.classList.contains("workspace-title-input")
  ) {
    return active
  }
  return null
}

function WorkspaceTitleField({
  id,
  title,
  token,
  onSaved,
  onError,
}: {
  id: string
  title: string
  token: string
  onSaved: (title: string) => void
  onError: (message: string) => void
}) {
  const [value, setValue] = useState(() => capitalizeTitle(title))
  const [saving, setSaving] = useState(false)
  const skipBlur = useRef(false)

  const save = async () => {
    const next =
      value.trim().length === 0 ? "Untitled dashboard" : capitalizeTitle(value.trim())
    setValue(next)
    if (next === title) return
    setSaving(true)
    try {
      const response = await fetch(
        apiUrl(`/api/v1/dashboards/${encodeURIComponent(id)}`),
        {
          method: "PATCH",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ operations: [{ op: "setTitle", title: next }] }),
        },
      )
      if (!response.ok) {
        setValue(capitalizeTitle(title))
        onError(`The title could not be saved (${response.status}).`)
        return
      }
      const body: unknown = await response.json()
      const saved =
        typeof body === "object" &&
        body !== null &&
        typeof (body as { title?: unknown }).title === "string"
          ? capitalizeTitle((body as { title: string }).title)
          : next
      setValue(saved)
      onSaved(saved)
    } catch {
      setValue(capitalizeTitle(title))
      onError("The title could not be saved.")
    } finally {
      setSaving(false)
    }
  }

  return (
    <label
      className="workspace-title-field"
      data-value={value || " "}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <input
        className="workspace-title-input"
        aria-label="Dashboard title"
        value={value}
        maxLength={120}
        disabled={saving}
        onChange={(event) => setValue(capitalizeTitle(event.target.value))}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === "Enter") {
            event.preventDefault()
            skipBlur.current = true
            event.currentTarget.blur()
            void save().finally(() => {
              skipBlur.current = false
            })
            return
          }
          if (event.key === "Escape") {
            event.preventDefault()
            setValue(capitalizeTitle(title))
            skipBlur.current = true
            event.currentTarget.blur()
          }
        }}
        onBlur={() => {
          if (skipBlur.current) {
            skipBlur.current = false
            return
          }
          void save()
        }}
      />
    </label>
  )
}

export function WorkspacePage() {
  const [list, setList] = useState<ListState>({ status: "loading" })
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const suppressOpen = useRef(false)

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
      navigate(
        `/app/d/${encodeURIComponent(created.id)}?token=${encodeURIComponent(created.manageToken)}`,
      )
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

  const openDashboard = (id: string) => {
    if (suppressOpen.current) {
      suppressOpen.current = false
      return
    }
    navigate(dashboardHref(id))
  }

  const blurTitleIfEditing = (blockOpen: boolean) => {
    const active = focusedTitleInput()
    if (!active) return false
    if (blockOpen) {
      suppressOpen.current = true
      window.setTimeout(() => {
        suppressOpen.current = false
      }, 400)
    }
    active.blur()
    return true
  }

  const updateTitle = (id: string, title: string) => {
    setList((current) =>
      current.status === "ready"
        ? {
            status: "ready",
            dashboards: current.dashboards.map((item) =>
              item.id === id ? { ...item, title, updatedAt: Date.now() } : item,
            ),
          }
        : current,
    )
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
            const token = getLocalToken(dashboard.id)
            return (
              <li key={dashboard.id}>
                <div
                  className="workspace-item"
                  role="link"
                  tabIndex={0}
                  onMouseDown={(event) => {
                    if (event.button !== 0) return
                    blurTitleIfEditing(true)
                  }}
                  onClick={() => openDashboard(dashboard.id)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault()
                      if (blurTitleIfEditing(true)) return
                      openDashboard(dashboard.id)
                    }
                  }}
                >
                  <div className="workspace-item-main">
                    {owned && token ? (
                      <WorkspaceTitleField
                        key={`${dashboard.id}:${dashboard.title}`}
                        id={dashboard.id}
                        title={dashboard.title}
                        token={token}
                        onSaved={(title) => updateTitle(dashboard.id, title)}
                        onError={setNotice}
                      />
                    ) : (
                      <p className="workspace-title-text">{dashboard.title}</p>
                    )}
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
                  <div
                    className="workspace-actions"
                    onMouseDown={(event: MouseEvent) => {
                      event.stopPropagation()
                      blurTitleIfEditing(false)
                    }}
                    onClick={(event: MouseEvent) => event.stopPropagation()}
                    onKeyDown={(event) => event.stopPropagation()}
                  >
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
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
    </main>
  )
}
