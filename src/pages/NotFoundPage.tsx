import { AppLink } from "../router"

export function NotFoundPage() {
  return (
    <main className="status-page">
      <p className="wordmark">Dashboardy</p>
      <h1>Page not found</h1>
      <p>That address does not match a page, a dashboard, or the workspace.</p>
      <div className="landing-actions">
        <AppLink className="primary-button" to="/">
          Home
        </AppLink>
        <AppLink className="text-button" to="/app">
          Workspace
        </AppLink>
      </div>
    </main>
  )
}
