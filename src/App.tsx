import { DashboardPage } from "./pages/DashboardPage"
import { LandingPage } from "./pages/LandingPage"
import { NotFoundPage } from "./pages/NotFoundPage"
import { WorkspacePage } from "./pages/WorkspacePage"
import { useRoute } from "./router"

export function App() {
  const route = useRoute()
  if (route.page === "landing") return <LandingPage />
  if (route.page === "workspace") return <WorkspacePage />
  if (route.page === "dashboard") {
    return <DashboardPage id={route.id} urlToken={route.urlToken} />
  }
  return <NotFoundPage />
}
