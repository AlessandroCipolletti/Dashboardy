import { AppLink } from "../router"

export function NotFoundPage() {
  return (
    <main className="status-page">
      <p className="wordmark">Dashboardy</p>
      <h1>Page not found</h1>
      <p>That address does not match a dashboard or the workspace.</p>
      <AppLink className="primary-button" to="/app">
        Back to dashboards
      </AppLink>
    </main>
  )
}
