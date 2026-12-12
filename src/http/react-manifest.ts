/**
 * Page URLs owned by the React app (web/src/router.tsx). The server answers
 * these with the SPA shell on direct navigation and refresh; any other non-API
 * path gets a real 404 instead of a blank page. A test keeps this list equal to
 * the router's routes.
 */
export const REACT_AREA_PATHS: Readonly<Record<string, readonly string[]>> = {
  home: ['/'],
  tournament: ['/tournament', '/tournament/create', '/tournament/edit/:id'],
  kategori: ['/kategori', '/kategori-seni/create', '/kategori-seni/edit/:id'],
  peserta: [
    '/peserta/tanding',
    '/peserta/seni',
    '/peserta/official',
    '/peserta/create/:type',
    '/peserta/edit/:type/:id',
    '/peserta/create-group/:type',
    '/peserta/create-group-seni',
  ],
  undian: ['/undian/tanding', '/undian/seni', '/undian/bagan'],
  jadwal: [
    '/pertandingan/jadwal/tanding',
    '/pertandingan/jadwal/seni',
    '/pertandingan/lihat-jadwal/pool/:nomorPool',
  ],
  rekap: [
    '/pertandingan/rekap-juara',
    '/pertandingan/rekap-medali',
    '/pertandingan/rekap-medali-seni',
  ],
  live: [
    '/tanding/gelanggang/:nomor',
    '/tanding/gelanggang/:nomor/:halaman',
    '/seni/pool/:nomor',
    '/seni/pool/:nomor/:halaman',
    '/seni/jadwal',
  ],
}

const ALL_PATTERNS: readonly string[] = Object.values(REACT_AREA_PATHS).flat()

/** Strip the trailing slash except for the root path. */
function normalisePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
}

/** Does a single pattern match the pathname? */
export function patternMatches(pathname: string, pattern: string): boolean {
  const path = normalisePath(pathname)
  const expected = normalisePath(pattern)

  if (expected === '/') return path === '/'

  const want = expected.split('/')
  const have = path.split('/')
  if (want.length !== have.length) return false

  for (let i = 0; i < want.length; i += 1) {
    const segment = want[i]!
    if (segment.startsWith(':')) continue
    if (segment === '*') return true
    if (segment !== have[i]) return false
  }

  return true
}

export function isReactOwnedPath(pathname: string): boolean {
  return ALL_PATTERNS.some(pattern => patternMatches(pathname, pattern))
}
