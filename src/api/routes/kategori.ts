/** Kategori admin screens (`docs/ADMIN_PORT_SPEC.md` §4). */
import {
  KATEGORI_SCREEN_PATH,
  KATEGORI_SENI_EDIT_SCREEN_PATH,
} from '../../../shared/kategori'
import type { ApiRoute } from '../index'
import { loadKategoriScreen, loadKategoriSeniEditScreen } from '../screens/kategori'

export const kategoriRoutes: readonly ApiRoute[] = [
  {
    path: KATEGORI_SCREEN_PATH,
    methods: {
      GET: (deps) => loadKategoriScreen(deps.database),
    },
  },
  {
    // `:id` comes from the Edge `/kategori-seni/edit/:id` path segment.
    path: KATEGORI_SENI_EDIT_SCREEN_PATH,
    methods: {
      GET: (deps) => loadKategoriSeniEditScreen(deps.params?.id ?? null, deps.database),
    },
  },
]
