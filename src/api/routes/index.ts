/**
 * `/api/v2` route table, assembled from one module per area so parallel page
 * workstreams never edit the same file.
 */
import type { ApiRoute } from '../index'
import { csrfRoutes } from './csrf'
import { jadwalRoutes } from './jadwal'
import { kategoriRoutes } from './kategori'
import { liveRoutes } from './live'
import { liveSeniRoutes } from './live-seni'
import { liveTandingRoutes } from './live-tanding'
import { pesertaRoutes } from './peserta'
import { rekapRoutes } from './rekap'
import { tournamentRoutes } from './tournament'
import { undianRoutes } from './undian'

export const ROUTES: readonly ApiRoute[] = [
  ...csrfRoutes,
  ...tournamentRoutes,
  ...kategoriRoutes,
  ...pesertaRoutes,
  ...undianRoutes,
  ...jadwalRoutes,
  ...rekapRoutes,
  ...liveRoutes,
  ...liveTandingRoutes,
  ...liveSeniRoutes,
]
