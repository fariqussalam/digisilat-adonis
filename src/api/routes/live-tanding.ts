/** Tanding live-screen routes: the operator page + the four role screens. */
import type { ApiRoute } from '../index'
import {
  TANDING_GELANGGANG_SCREEN_PATH,
  TANDING_HALAMAN_SCREEN_PATH,
  type RequestParams,
} from '../../../shared/live'
import { loadTandingGelanggangScreen, loadTandingHalamanScreen } from '../screens/live-tanding'

/** Query string as a flat `string → string` record (first value wins). */
function queryParams(request: Request | undefined): RequestParams {
  if (!request) return {}
  const params: Record<string, string> = {}
  for (const [key, value] of new URL(request.url).searchParams) {
    if (!(key in params)) params[key] = value
  }
  return params
}

/**
 * `/api/v2/screens/tanding/gelanggang/:nomor` and
 * `/api/v2/screens/tanding/halaman/:nomor/:halaman`.
 *
 * The API seam matches `:param` segments (static routes win), so these keep the
 * exact path shape promised by docs/LIVE_PORT_SPEC.md §2.2.
 */
export const liveTandingRoutes: readonly ApiRoute[] = [
  {
    path: TANDING_GELANGGANG_SCREEN_PATH,
    methods: {
      GET: (deps) => loadTandingGelanggangScreen(deps.params?.nomor ?? null, deps.database),
    },
  },
  {
    path: TANDING_HALAMAN_SCREEN_PATH,
    methods: {
      GET: (deps) =>
        loadTandingHalamanScreen(
          deps.params?.nomor ?? null,
          deps.params?.halaman ?? null,
          queryParams(deps.request),
          deps.database,
        ),
    },
  },
]
