/** CSRF bootstrap route (cookie + token for native form POSTs). */
import type { ApiRoute } from '../index'
import { CSRF_PATH, loadCsrfBootstrap } from '../csrf'

export const csrfRoutes: readonly ApiRoute[] = [
  {
    path: CSRF_PATH,
    load: (deps) => loadCsrfBootstrap(deps.request),
  },
]
