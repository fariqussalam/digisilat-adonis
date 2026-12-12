import { SchedulePrint } from './screens/jadwal/SchedulePrint'
import { Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router'
import { AdminLayout } from './layout/AdminLayout'
import { LiveAdminLayout } from './layout/LiveAdminLayout'
import { PertandinganLayout } from './layout/PertandinganLayout'
import { Home } from './screens/Home'
import { TournamentList } from './screens/tournament/TournamentList'
import { TournamentCreate } from './screens/tournament/TournamentCreate'
import { TournamentEdit } from './screens/tournament/TournamentEdit'
import { KategoriList } from './screens/kategori/KategoriList'
import { KategoriSeniCreate } from './screens/kategori/KategoriSeniCreate'
import { KategoriSeniEdit } from './screens/kategori/KategoriSeniEdit'
import { PesertaTanding } from './screens/peserta/PesertaTanding'
import { PesertaSeni } from './screens/peserta/PesertaSeni'
import { PesertaOfficial } from './screens/peserta/PesertaOfficial'
import { PesertaForm } from './screens/peserta/PesertaForm'
import { PesertaGroupForm } from './screens/peserta/PesertaGroupForm'
import { UndianTanding } from './screens/undian/UndianTanding'
import { UndianSeni } from './screens/undian/UndianSeni'
import { UndianBagan } from './screens/undian/UndianBagan'
import { JadwalTanding } from './screens/jadwal/JadwalTanding'
import { JadwalSeni } from './screens/jadwal/JadwalSeni'
import { RekapJuara } from './screens/rekap/RekapJuara'
import { RekapMedali } from './screens/rekap/RekapMedali'
import { TandingAdmin } from './screens/live/tanding/TandingAdmin'
import { TandingHalaman } from './screens/live/tanding/TandingHalaman'
import { SeniAdmin } from './screens/live/seni/SeniAdmin'
import { SeniHalaman } from './screens/live/seni/SeniHalaman'
import { SeniJadwal } from './screens/live/seni/SeniJadwal'

/** `params` are read by the screens themselves; this only keeps the outlet. */
function RootLayout() {
  return <Outlet />
}

function AdminLayoutRoute() {
  return (
    <AdminLayout>
      <Outlet />
    </AdminLayout>
  )
}

function LiveAdminLayoutRoute() {
  return (
    <LiveAdminLayout>
      <Outlet />
    </LiveAdminLayout>
  )
}

function PertandinganLayoutRoute() {
  return (
    <PertandinganLayout>
      <Outlet />
    </PertandinganLayout>
  )
}

function NotFound() {
  return (
    <div className="container-fluid p-0">
      <div className="card">
        <div className="card-body">
          <h3>404</h3>
          <p className="mb-0">
            Halaman tidak ditemukan. <a href="/">Kembali ke daftar turnamen</a>.
          </p>
        </div>
      </div>
    </div>
  )
}

const rootRoute = createRootRoute({
  component: RootLayout,
  notFoundComponent: NotFound,
})

const adminLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'admin-layout',
  component: AdminLayoutRoute,
})

const liveAdminLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'live-admin-layout',
  component: LiveAdminLayoutRoute,
})

const pertandinganLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: 'pertandingan-layout',
  component: PertandinganLayoutRoute,
})

/* ------------------------------------------------------------------------- */
/* Admin pages: everything after the list lives under /turnamen/$tid         */
/* ------------------------------------------------------------------------- */

const rootListRoute = createRoute({ getParentRoute: () => adminLayout, path: '/', component: TournamentList })
const homeRoute = createRoute({ getParentRoute: () => adminLayout, path: '/turnamen/$tid', component: Home })
const tournamentRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen',
  component: TournamentList,
})
const tournamentCreateRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/baru',
  component: TournamentCreate,
})
const tournamentEditRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/edit',
  component: TournamentEdit,
})

const kategoriRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/kategori',
  component: KategoriList,
})
const kategoriSeniCreateRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/kategori-seni/create',
  component: KategoriSeniCreate,
})
const kategoriSeniEditRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/kategori-seni/edit/$id',
  component: KategoriSeniEdit,
})

const pesertaTandingRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/peserta/tanding',
  component: PesertaTanding,
})
const pesertaSeniRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/peserta/seni',
  component: PesertaSeni,
})
const pesertaOfficialRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/peserta/official',
  component: PesertaOfficial,
})
const pesertaCreateRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/peserta/create/$type',
  component: PesertaForm,
})
const pesertaEditRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/peserta/edit/$type/$id',
  component: PesertaForm,
})
const pesertaCreateGroupRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/peserta/create-group/$type',
  component: PesertaGroupForm,
})
const pesertaCreateGroupSeniRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/peserta/create-group-seni',
  component: PesertaGroupForm,
})

const undianTandingRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/undian/tanding',
  // TanStack Router only exposes declared search params; without this the
  // `?kelas=` filter is dropped from `useSearch()` and the table never loads.
  validateSearch: (search: Record<string, unknown>) => ({
    // The router's default parser JSON-decodes `?kelas=3` to the number 3;
    // normalise either form to the string the legacy URLs use.
    kelas:
      search.kelas === undefined || search.kelas === null || search.kelas === ''
        ? undefined
        : String(search.kelas),
  }),
  component: UndianTanding,
})
const undianSeniRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/undian/seni',
  validateSearch: (search: Record<string, unknown>) => ({
    kategori:
      search.kategori === undefined || search.kategori === null || search.kategori === ''
        ? undefined
        : String(search.kategori),
  }),
  component: UndianSeni,
})
const undianBaganRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/undian/bagan',
  component: UndianBagan,
})

const jadwalTandingRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/pertandingan/jadwal/tanding',
  component: JadwalTanding,
})
const jadwalSeniRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/pertandingan/jadwal/seni',
  component: JadwalSeni,
})
const rekapJuaraRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/pertandingan/rekap-juara',
  component: RekapJuara,
})
const rekapMedaliRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/pertandingan/rekap-medali',
  component: RekapMedali,
})
const rekapMedaliSeniRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/pertandingan/rekap-medali-seni',
  component: RekapMedali,
})
const lihatJadwalSeniRoute = createRoute({
  getParentRoute: () => adminLayout,
  path: '/turnamen/$tid/pertandingan/lihat-jadwal/pool/$nomorPool',
  component: SeniJadwal,
})

/* ------------------------------------------------------------------------- */
/* Live pages                                                                */
/* ------------------------------------------------------------------------- */

const tandingAdminRoute = createRoute({
  getParentRoute: () => liveAdminLayout,
  path: '/turnamen/$tid/tanding/gelanggang/$nomor',
  component: TandingAdmin,
})
const tandingHalamanRoute = createRoute({
  getParentRoute: () => pertandinganLayout,
  path: '/turnamen/$tid/tanding/gelanggang/$nomor/$halaman',
  component: TandingHalaman,
})
const seniAdminRoute = createRoute({
  getParentRoute: () => liveAdminLayout,
  path: '/turnamen/$tid/seni/pool/$nomor',
  component: SeniAdmin,
})
const seniHalamanRoute = createRoute({
  getParentRoute: () => pertandinganLayout,
  path: '/turnamen/$tid/seni/pool/$nomor/$halaman',
  component: SeniHalaman,
})
const seniJadwalRoute = createRoute({
  getParentRoute: () => pertandinganLayout,
  path: '/turnamen/$tid/seni/jadwal',
  component: SeniJadwal,
})

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: '/turnamen/$tid/cetak/$jenis', component: SchedulePrint }),
  adminLayout.addChildren([
    rootListRoute,
    homeRoute,
    tournamentRoute,
    tournamentCreateRoute,
    tournamentEditRoute,
    kategoriRoute,
    kategoriSeniCreateRoute,
    kategoriSeniEditRoute,
    pesertaTandingRoute,
    pesertaSeniRoute,
    pesertaOfficialRoute,
    pesertaCreateRoute,
    pesertaEditRoute,
    pesertaCreateGroupRoute,
    pesertaCreateGroupSeniRoute,
    undianTandingRoute,
    undianSeniRoute,
    undianBaganRoute,
    jadwalTandingRoute,
    jadwalSeniRoute,
    rekapJuaraRoute,
    rekapMedaliRoute,
    rekapMedaliSeniRoute,
    lihatJadwalSeniRoute,
  ]),
  liveAdminLayout.addChildren([tandingAdminRoute, seniAdminRoute]),
  pertandinganLayout.addChildren([tandingHalamanRoute, seniHalamanRoute, seniJadwalRoute]),
])

/** Code-based route tree (no file-based generation). */
/**
 * Plan URLs are plain query strings (`?kelas=3`, `?kategori=4`, `?pool=2`), and
 * the legacy pages read them with loose string/number equality. TanStack
 * Router's default JSON-based serializer would turn them into `?kelas="3"`, so
 * use standard URLSearchParams on both directions to keep the frozen URLs.
 */
function parseSearch(search: string): Record<string, string> {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const result: Record<string, string> = {}
  for (const [key, value] of params) result[key] = value
  return result
}

function stringifySearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined || value === null || value === '') continue
    params.set(key, String(value))
  }
  const query = params.toString()
  return query ? `?${query}` : ''
}

export const router = createRouter({ routeTree, parseSearch, stringifySearch })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
