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
}: {
  id: string
  title: string
  editable: boolean
  saveState: SaveState
  expiresAt: number | null
  urlToken: string | null
  onRename: (title: string) => void
}) {
  const [copied, setCopied] = useState<"public" | "edit" | null>(null)

  const copy = async (kind: "public" | "edit", url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(kind)
      window.setTimeout(
        () => setCopied((current) => (current === kind ? null : current)),
        1600,
      )
    } catch {
      setCopied(null)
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
      <AppLink className="text-button" to="/app">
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
          onClick={() => void copy("public", publicLink)}
        >
          {copied === "public" ? "Copied" : "Copy public link"}
        </button>
        {editLink ? (
          <button
            className="text-button"
            type="button"
            onClick={() => void copy("edit", editLink)}
          >
            {copied === "edit" ? "Copied" : "Copy edit link"}
          </button>
        ) : null}
      </div>
    </header>
  )
}
