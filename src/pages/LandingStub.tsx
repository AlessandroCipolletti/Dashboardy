import { AppLink } from "../router"

export function LandingStub() {
  return (
    <main className="status-page">
      <p className="wordmark">Dashboardy</p>
      <h1>Dashboards for people and agents</h1>
      <p>Open the workspace to see every dashboard, newest first.</p>
      <AppLink className="primary-button" to="/app">
        Open dashboards
      </AppLink>
    </main>
  )
}
