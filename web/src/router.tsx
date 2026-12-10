import { Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { TournamentList } from './screens/TournamentList'

function RootLayout() {
  return <Outlet />
}

const rootRoute = createRootRoute({
  component: RootLayout,
})

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: TournamentList,
})

const routeTree = rootRoute.addChildren([indexRoute])

/**
 * The Bun server answers both `/app` and `/app/` with the SPA shell. TanStack
 * Router strips the `basepath` from a *trailing-slash* path, so the bare `/app`
 * URL would render nothing. Canonicalise it to `/app/` before the router reads
 * `window.location` (createRouter builds the browser history eagerly).
 */
function canonicaliseBasePath(): void {
  if (typeof window === 'undefined') return
  const { pathname, search, hash } = window.location
  if (pathname === '/app') {
    window.history.replaceState(null, '', `/app/${search}${hash}`)
  }
}

canonicaliseBasePath()

/**
 * Code-based route tree (no file-based generation).
 *
 * `basepath` mirrors Vite's `base: '/app/'`: the Bun server serves this SPA at
 * `/app/`, so the browser URL is `/app/` while the route itself is `/`.
 */
export const router = createRouter({ routeTree, basepath: '/app' })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
