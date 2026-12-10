/**
 * Regression guard for the `url` view global.
 *
 * The legacy sidebar highlights items with `url.includes('kategori')` etc. In
 * Adonis, the shared `url` global is the PATHNAME ONLY (query string stripped).
 * Passing path+query lights up unrelated nav items, e.g. `/undian/seni?kategori=1`
 * would mark "Kategori" active as well as "Undian Seni" — verified against the
 * live oracle: exactly one `sidebar-item active` there.
 *
 * The full path+query belongs to the `current_url` local used by the scoring
 * pages (legacy `request.url()`), not to this global.
 */
import { describe, expect, it } from 'bun:test'
import { createContext } from '../../src/http/context'
import type { RouteDef } from '../../src/routes/manifest'

const route: RouteDef = {
  method: 'GET',
  path: '/undian/seni',
  handler: 'UndianController.seni',
  source: 'test',
}

function contextFor(requestUrl: string) {
  return createContext({
    request: new Request(requestUrl),
    route,
    params: {},
    parsed: { __digisilatParsed: true, body: {}, rawBody: {}, files: {} },
    cookies: {},
    csrfToken: 'TOKEN',
    activeTournament: null,
    pendingCookies: [],
  })
}

const locals = {
  nomor_gelanggang: '1',
  halaman: { list: [] },
  pertandinganList: [],
  pertandinganAktif: null,
}

describe('url view global', () => {
  it('renders pathname only, without the query string', async () => {
    const response = await contextFor('http://localhost/tanding/gelanggang/1?for_printed=1').render(
      'tanding.admin',
      locals,
    )
    const html = await response.text()

    // partials/pengumuman prints the global as a hidden form value.
    expect(html).toContain('name="url" value="/tanding/gelanggang/1"')
    expect(html).not.toContain('name="url" value="/tanding/gelanggang/1?for_printed=1"')
  })

  it('does not let query values activate unrelated sidebar items', async () => {
    const response = await contextFor('http://localhost/undian/seni?kategori=1').render('index', {})
    const html = await response.text()

    // `/undian/seni` highlights only "Undian Seni"; `?kategori=1` must not also
    // highlight the "Kategori" item.
    expect(html).toContain('href="/undian/seni"')
    const activeItems = html.match(/sidebar-item active/g)?.length ?? 0
    expect(activeItems).toBe(1)
  })
})
