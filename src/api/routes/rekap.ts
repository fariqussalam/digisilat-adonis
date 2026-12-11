/** Rekap screen routes (`/api/v2/screens/rekap-*`). */
import {
  REKAP_JUARA_SCREEN_PATH,
  REKAP_MEDALI_SCREEN_PATH,
  REKAP_MEDALI_SENI_SCREEN_PATH,
} from '../../../shared/jadwal'
import type { ApiRoute } from '../index'
import {
  loadRekapJuaraScreen,
  loadRekapMedaliScreen,
  loadRekapMedaliSeniScreen,
} from '../screens/rekap'

export const rekapRoutes: readonly ApiRoute[] = [
  {
    path: REKAP_JUARA_SCREEN_PATH,
    methods: {
      GET: (deps) => loadRekapJuaraScreen(deps.database),
    },
  },
  {
    path: REKAP_MEDALI_SCREEN_PATH,
    methods: {
      GET: (deps) => loadRekapMedaliScreen(deps.database),
    },
  },
  {
    // Documented 501 (plan §6 #6): the legacy route rendered a view that never
    // existed. The screen renders the same message instead of a table.
    path: REKAP_MEDALI_SENI_SCREEN_PATH,
    methods: {
      GET: (deps) => loadRekapMedaliSeniScreen(deps.database),
    },
  },
]
