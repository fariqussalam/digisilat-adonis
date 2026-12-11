/** Jadwal screen routes (`/api/v2/screens/jadwal-*`, `seni-jadwal`). */
import {
  JADWAL_SENI_SCREEN_PATH,
  JADWAL_TANDING_SCREEN_PATH,
  SENI_JADWAL_ALL_SCREEN_PATH,
  SENI_JADWAL_SCREEN_PATH,
} from '../../../shared/jadwal'
import type { ApiRoute } from '../index'
import {
  loadJadwalSeniScreen,
  loadJadwalTandingScreen,
  loadSeniJadwalScreen,
} from '../screens/jadwal'

/**
 * The schedule filters travel as query parameters (`?kelas=`, `?kategori=`),
 * exactly like the legacy GET forms; the pool number is a `:param` segment.
 */
function queryParam(request: Request | undefined, name: string): string | null {
  if (!request) return null
  return new URL(request.url).searchParams.get(name)
}

export const jadwalRoutes: readonly ApiRoute[] = [
  {
    path: JADWAL_TANDING_SCREEN_PATH,
    methods: {
      GET: (deps) => loadJadwalTandingScreen(queryParam(deps.request, 'kelas'), deps.database),
    },
  },
  {
    path: JADWAL_SENI_SCREEN_PATH,
    methods: {
      GET: (deps) => loadJadwalSeniScreen(queryParam(deps.request, 'kategori'), deps.database),
    },
  },
  {
    // `/seni/jadwal`: the same read-only view without a pool filter.
    path: SENI_JADWAL_ALL_SCREEN_PATH,
    methods: {
      GET: (deps) => loadSeniJadwalScreen(null, deps.database),
    },
  },
  {
    // Dynamic segment: the route owns the pool number the screen is scoped to.
    path: SENI_JADWAL_SCREEN_PATH,
    methods: {
      GET: (deps) => loadSeniJadwalScreen(deps.params?.nomor_pool ?? null, deps.database),
    },
  },
]
