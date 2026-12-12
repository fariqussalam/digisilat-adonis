/**
 * `/api/v2` route table, assembled from one module per area so parallel page
 * workstreams never edit the same file.
 */
import type { ApiRoute } from '../index'
import { csrfRoutes } from './csrf'
import { jadwalRoutes } from './jadwal'
import { liveRoutes } from './live'
import { liveSeniRoutes } from './live-seni'
import { liveTandingRoutes } from './live-tanding'
import { undianRoutes } from './undian'

export const ROUTES: readonly ApiRoute[] = [
  ...csrfRoutes,
  ...undianRoutes,
  ...jadwalRoutes,
  ...liveRoutes,
  ...liveTandingRoutes,
  ...liveSeniRoutes,
]
