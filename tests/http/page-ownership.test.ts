/**
 * Full-cutover coverage guard.
 *
 * Every GET route in the frozen manifest is either a React page (owned by the
 * SPA in `REACT_PAGES=all`) or an explicitly server-only GET (downloads, prints,
 * JSON/partial endpoints and state-changing legacy GET actions). A new GET
 * route that is neither fails this test instead of silently rendering an Edge
 * page after the Edge tree is deleted.
 */
import { describe, expect, it } from 'bun:test'
import { isReactOwnedPath } from '../../src/http/react-manifest'
import { routes } from '../../src/routes/manifest'

/** GET routes that must keep hitting the server (never the SPA shell). */
const SERVER_ONLY_GET: readonly RegExp[] = [
  /^\/file\/download$/,
  /^\/pertandingan\/cetak-jadwal/,
  /^\/pertandingan\/generate-jadwal/,
  /^\/pertandingan\/export-pdf$/,
  /^\/pertandingan\/get-nilai$/,
  /^\/pertandingan\/bracket-info$/,
  /^\/tanding\/pengumuman-pemenang/,
  /^\/pertandingan\/jadwal\/(reset|update)/,
  /^\/tournament\/(seed|delete-data)/,
  /^\/kategori-seni\/(manual-update|delete)/,
  /^\/undian\/(undi|lock)/,
  /^\/seni\/jadwal\/mulai/,
]

/** Fill `:param` segments with a representative value. */
function samplePath(path: string): string {
  return path.replace(/:([A-Za-z_]+)/g, '1')
}

function isServerOnly(path: string): boolean {
  return SERVER_ONLY_GET.some((pattern) => pattern.test(path))
}

describe('page ownership — every GET page is covered', () => {
  const getRoutes = routes.filter((route) => route.method === 'GET')
  const pageRoutes = getRoutes.filter((route) => !isServerOnly(route.path))

  it('has at least the known admin + live page set', () => {
    expect(pageRoutes.length).toBeGreaterThanOrEqual(25)
  })

  it('owns every page GET in all mode', () => {
    for (const route of pageRoutes) {
      const path = samplePath(route.path)
      expect({ path, owned: isReactOwnedPath(path, 'all') }).toEqual({ path, owned: true })
    }
  })

  it('never owns a server-only GET', () => {
    for (const route of getRoutes.filter((r) => isServerOnly(r.path))) {
      const path = samplePath(route.path)
      expect({ path, owned: isReactOwnedPath(path, 'all') }).toEqual({ path, owned: false })
    }
  })
})
