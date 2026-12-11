/** CSRF bootstrap route (cookie + token for native form POSTs). */
import type { ApiRoute } from '../index'
import { CSRF_PATH, loadCsrfBootstrap } from '../csrf'

export const csrfRoutes: readonly ApiRoute[] = [
  {
    path: CSRF_PATH,
    methods: {
      GET: (deps) => loadCsrfBootstrap(deps.request),
    },
  },
]
