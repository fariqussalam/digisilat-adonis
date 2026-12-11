/**
 * Undian screen routes.
 *
 * The three Edge pages use query-string filters (`?kelas=`, `?kategori=`), not
 * path parameters, so the routes stay static (`/api/v2/screens/undian/<page>`).
 * The loader validates the payload against `shared/undian.ts` and must not touch
 * the Edge templates.
 */
import {
  UNDIAN_BAGAN_SCREEN_PATH,
  UNDIAN_SENI_SCREEN_PATH,
  UNDIAN_TANDING_SCREEN_PATH,
} from '../../../shared/undian'
import type { ApiRoute } from '../index'
import {
  loadUndianBaganScreen,
  loadUndianSeniScreen,
  loadUndianTandingScreen,
} from '../screens/undian'

/** Raw query value (`null` when absent); an empty `?kelas=` stays `''`. */
function queryParam(request: Request | undefined, name: string): string | null {
  if (!request) return null
  return new URL(request.url).searchParams.get(name)
}

export const undianRoutes: readonly ApiRoute[] = [
  {
    path: UNDIAN_TANDING_SCREEN_PATH,
    methods: {
      GET: (deps) => loadUndianTandingScreen(queryParam(deps.request, 'kelas'), deps.database),
    },
  },
  {
    path: UNDIAN_SENI_SCREEN_PATH,
    methods: {
      GET: (deps) => loadUndianSeniScreen(queryParam(deps.request, 'kategori'), deps.database),
    },
  },
  {
    path: UNDIAN_BAGAN_SCREEN_PATH,
    methods: {
      GET: (deps) => loadUndianBaganScreen(deps.database),
    },
  },
]
