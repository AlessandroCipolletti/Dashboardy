import { useState } from "react"
import { pageUrl } from "../api"
import { AppLink } from "../router"
import type { SaveState } from "../persistence/useDashboard"
import { expiryLabel } from "../pages/time"

export function DashboardBar({
  id,
  title,
  editable,
  saveState,
  expiresAt,
  urlToken,
  onRename,
  onBeforeCopy,
}: {
  id: string
  title: string
  editable: boolean
  saveState: SaveState
  expiresAt: number | null
  urlToken: string | null
  onRename: (title: string) => void
  onBeforeCopy?: () => Promise<void>
}) {
  const [copied, setCopied] = useState<"public" | "edit" | null>(null)
  const [copying, setCopying] = useState(false)

  const copy = async (kind: "public" | "edit", url: string) => {
    if (copying) return
    setCopying(true)
    try {
      if (onBeforeCopy) await onBeforeCopy()
      if (!navigator.clipboard?.writeText) return
      await navigator.clipboard.writeText(url)
      setCopied(kind)
      window.setTimeout(
        () => setCopied((current) => (current === kind ? null : current)),
        1600,
      )
    } catch {
      setCopied(null)
    } finally {
      setCopying(false)
    }
  }

  const publicLink = pageUrl(`/app/d/${encodeURIComponent(id)}`)
  const editLink =
    urlToken === null ? null : `${publicLink}?token=${encodeURIComponent(urlToken)}`
  const saveLabel =
    saveState === "saving"
      ? "Saving..."
      : saveState === "failed"
        ? "Save failed"
        : "Saved"

  return (
    <header className="dashboard-bar">
      <AppLink className="text-button dashboard-back" to="/app">
        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
          <path
            d="M10.5 3.5 6 8l4.5 4.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        Dashboards
      </AppLink>
      {editable ? (
        <input
          key={id}
          className="dashboard-title-input"
          aria-label="Dashboard title"
          defaultValue={title}
          maxLength={120}
          onChange={(event) => onRename(event.target.value)}
        />
      ) : (
        <h1 className="dashboard-title">{title}</h1>
      )}
      <div className="dashboard-bar-status">
        {editable ? (
          <>
            <span className="pill is-editable">Editable</span>
            <span className={saveState === "failed" ? "pill is-danger" : "pill"}>
              {saveLabel}
            </span>
          </>
        ) : (
          <span className="pill">Read-only</span>
        )}
        {expiresAt !== null ? (
          <span className="pill is-expiry">{expiryLabel(expiresAt)}</span>
        ) : null}
      </div>
      <div className="dashboard-bar-actions">
        <button
          className="text-button"
          type="button"
          disabled={copying}
          onClick={() => void copy("public", publicLink)}
        >
          {copied === "public" ? "Copied" : copying ? "Saving…" : "Copy public link"}
        </button>
        {editLink ? (
          <button
            className="text-button"
            type="button"
            disabled={copying}
            onClick={() => void copy("edit", editLink)}
          >
            {copied === "edit" ? "Copied" : copying ? "Saving…" : "Copy edit link"}
          </button>
        ) : null}
      </div>
    </header>
  )
}
