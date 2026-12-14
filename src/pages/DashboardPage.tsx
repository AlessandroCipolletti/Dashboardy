import { Dashboard } from "../dashboard/Dashboard"
import { DashboardBar } from "../dashboard/DashboardBar"
import { useDashboard } from "../persistence/useDashboard"
import { AppLink } from "../router"

export function DashboardPage({ id, urlToken }: { id: string; urlToken: string | null }) {
  // Only ?token= edits. A plain /app/d/:id link stays read-only even in the
  // browser that created the dashboard (localStorage is used from /app Open).
  const { state, commit, rename, flushNow } = useDashboard(id, urlToken)

  if (state.status === "loading") {
    return (
      <main className="status-page">
        <p>Loading dashboard…</p>
      </main>
    )
  }
  if (state.status === "not-found") {
    return (
      <main className="status-page">
        <h1>Dashboard not found</h1>
        <p>This link does not match a dashboard.</p>
        <AppLink className="primary-button" to="/app">
          Back to dashboards
        </AppLink>
      </main>
    )
  }
  if (state.status === "expired") {
    return (
      <main className="status-page">
        <h1>Dashboard expired</h1>
        <p>
          Agent dashboards stay online for 7 days. This one has passed that window and is
          no longer available.
        </p>
        <AppLink className="primary-button" to="/app">
          Back to dashboards
        </AppLink>
      </main>
    )
  }
  if (state.status === "error") {
    return (
      <main className="status-page">
        <h1>Dashboard unavailable</h1>
        <p>{state.message}</p>
        <AppLink className="primary-button" to="/app">
          Back to dashboards
        </AppLink>
      </main>
    )
  }

  return (
    <div
      className={
        state.editable ? "dashboard-screen" : "dashboard-screen is-readonly is-public"
      }
    >
      {state.editable ? (
        <DashboardBar
          id={id}
          title={state.title}
          editable={state.editable}
          saveState={state.saveState}
          expiresAt={state.expiresAt}
          urlToken={urlToken}
          onRename={rename}
          onBeforeCopy={flushNow}
        />
      ) : null}
      <Dashboard
        key={id}
        document={state.document}
        commit={commit}
        readOnly={!state.editable}
      />
    </div>
  )
}
