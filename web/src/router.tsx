import { Outlet, createRootRoute, createRoute, createRouter, redirect } from '@tanstack/react-router'
import { AdminLayout } from './layout/AdminLayout'
import { TournamentList } from './screens/TournamentList'

/**
 * Shell for every route: the legacy admin layout wraps the page content.
 * Redirect routes throw in `beforeLoad`, so the layout never mounts for them.
 */
function RootLayout() {
  return (
    <AdminLayout>
      <Outlet />
    </AdminLayout>
  )
}

const rootRoute = createRootRoute({
  component: RootLayout,
})

const tournamentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tournament',
  component: TournamentList,
})

/**
 * `/` and the Phase 1 `/app` entry point both land on the tournament list.
 * There is deliberately **no** `basepath`: the server serves this SPA from the
 * legacy URL (`GET /tournament` with `REACT_PAGES=tournament`), while Vite's
 * build still emits assets under `/app/assets` (see `vite.config.ts`).
 */
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/tournament' })
  },
})

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/app',
  beforeLoad: () => {
    throw redirect({ to: '/tournament' })
  },
})

const routeTree = rootRoute.addChildren([tournamentRoute, indexRoute, appRoute])

/** Code-based route tree (no file-based generation). */
export const router = createRouter({ routeTree })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
