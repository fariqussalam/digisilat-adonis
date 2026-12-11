/**
 * Peserta admin screens (`docs/ADMIN_PORT_SPEC.md` §5).
 *
 * The `/api/v2` router captures `:param` segments (`deps.params`), so the two
 * parameterised screens keep the Edge path segments:
 *   `/api/v2/screens/peserta/list/:type`       ← the three list pages
 *   `/api/v2/screens/peserta/form/:type`       ← `/peserta/create/:type`
 *   `/api/v2/screens/peserta/form/:type/:id`   ← `/peserta/edit/:type/:id`
 *   `/api/v2/screens/peserta/group-form/:type` ← the two bulk-add pages
 */
import {
  PESERTA_FORM_EDIT_SCREEN_PATH,
  PESERTA_FORM_SCREEN_PATH,
  PESERTA_GROUP_FORM_SCREEN_PATH,
  PESERTA_LIST_SCREEN_PATH,
} from '../../../shared/peserta'
import type { ApiRoute } from '../index'
import {
  loadPesertaFormScreen,
  loadPesertaGroupFormScreen,
  loadPesertaListScreen,
} from '../screens/peserta'

export const pesertaRoutes: readonly ApiRoute[] = [
  {
    path: PESERTA_LIST_SCREEN_PATH,
    methods: { GET: (deps) => loadPesertaListScreen(deps.params?.type, deps.database) },
  },
  {
    path: PESERTA_FORM_SCREEN_PATH,
    methods: {
      GET: (deps) =>
        loadPesertaFormScreen({ type: deps.params?.type ?? null, id: null }, deps.database),
    },
  },
  {
    path: PESERTA_FORM_EDIT_SCREEN_PATH,
    methods: {
      GET: (deps) =>
        loadPesertaFormScreen(
          { type: deps.params?.type ?? null, id: deps.params?.id ?? null },
          deps.database,
        ),
    },
  },
  {
    path: PESERTA_GROUP_FORM_SCREEN_PATH,
    methods: {
      GET: (deps) =>
        loadPesertaGroupFormScreen({ type: deps.params?.type ?? null }, deps.database),
    },
  },
]
