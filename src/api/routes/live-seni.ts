/**
 * Seni live-screen API routes.
 *
 * Parameterised paths (`:nomor`, `:halaman`) are matched by
 * `matchApiPath` in `src/api/index.ts`; the decoded segments arrive as
 * `deps.params`. Both the pool page and the role pages are read-only GETs — the
 * score mutations stay on the legacy socket events, and starting/stopping a
 * performance stays on the legacy `POST /seni/jadwal/mulai-pertandingan`
 * (called by the React admin screen through the shared mutation helper).
 */
import { SENI_HALAMAN_SCREEN_PATH, SENI_POOL_SCREEN_PATH } from '../../../shared/live-seni'
import type { ApiRoute } from '../index'
import { loadSeniHalamanScreen, loadSeniPoolScreen } from '../screens/live-seni'

export const liveSeniRoutes: readonly ApiRoute[] = [
  {
    path: SENI_POOL_SCREEN_PATH,
    methods: {
      GET: (deps) => loadSeniPoolScreen(deps.params?.nomor ?? '', deps.database),
    },
  },
  {
    path: SENI_HALAMAN_SCREEN_PATH,
    methods: {
      GET: (deps) =>
        loadSeniHalamanScreen(
          deps.params?.nomor ?? '',
          deps.params?.halaman ?? '',
          deps.database,
          deps.request,
        ),
    },
  },
]
