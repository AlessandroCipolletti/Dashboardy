import { Dashboard } from "../dashboard/Dashboard"
import { DashboardBar } from "../dashboard/DashboardBar"
import { getLocalToken } from "../persistence/dashboardTokens"
import { useDashboard } from "../persistence/useDashboard"
import { AppLink } from "../router"

export function DashboardPage({ id, urlToken }: { id: string; urlToken: string | null }) {
  const token = urlToken ?? getLocalToken(id)
  const { state, commit, rename } = useDashboard(id, token)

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
    <div className={state.editable ? "dashboard-screen" : "dashboard-screen is-readonly"}>
      <DashboardBar
        id={id}
        title={state.title}
        editable={state.editable}
        saveState={state.saveState}
        expiresAt={state.expiresAt}
        urlToken={urlToken}
        onRename={rename}
      />
      <Dashboard
        key={id}
        document={state.document}
        commit={commit}
        readOnly={!state.editable}
      />
    </div>
  )
}
