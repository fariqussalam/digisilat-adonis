/**
 * Helper conformance: exact markup produced by the legacy framework globals.
 * Strings below are quoted from the oracle capture (fixtures/legacy/http/...),
 * so a change here is a UI regression.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRenderer, renderView } from '../../src/views/index'

const root = join(import.meta.dir, '..', '..')

function fixture(rel: string): string {
  return readFileSync(join(root, 'fixtures/legacy', rel), 'utf8')
}

const ctx = { csrfToken: 'TOKEN', url: '/', activeTournament: null }

describe('framework helpers', () => {
  it('style() appends .css and emits a self-closed link', async () => {
    const html = await renderInline(`{{ style('css/app') }}|{{ style('lib/vex.css') }}`)
    expect(html.trim()).toBe(
      '<link rel="stylesheet" href="/css/app.css" />|<link rel="stylesheet" href="/lib/vex.css" />',
    )
  })

  it('script() appends .js and emits the legacy script tag', async () => {
    const html = await renderInline(`{{ script('js/app.js') }}|{{ script('lib/x') }}`)
    expect(html.trim()).toBe(
      '<script type="text/javascript" src="/js/app.js"></script>|<script type="text/javascript" src="/lib/x.js"></script>',
    )
  })

  it('csrfField() emits the legacy hidden input', async () => {
    const html = await renderInline(`{{ csrfField() }}`)
    expect(html.trim()).toBe('<input type="hidden" name="_csrf" value="TOKEN">')
  })

  it('route() resolves names and interpolates params', async () => {
    const html = await renderInline(
      `{{ route('TournamentController.index') }}|` +
        `{{ route('TournamentController.edit', { id: 7 }) }}|` +
        `{{ route('PesertaController.edit', { type: 'seni', id: 3 }) }}`,
    )
    expect(html.trim()).toBe('/tournament|/tournament/edit/7|/peserta/edit/seni/3')
  })

  it('bare falsy identifiers render empty, member chains render literally (engine semantics)', async () => {
    const html = await renderInline(`[{{ zero }}][{{ missing }}][{{ chain.value }}]`, {
      zero: 0,
      chain: {},
    })
    // `0` and a missing bare local become '', while a member chain whose value
    // is undefined prints the literal text - the load-bearing quirk documented
    // in audit 06 §2.3. Any "helpful" engine would change bytes everywhere.
    expect(html.trim()).toBe('[][][undefined]')
  })

  it('renders the legacy layout with the exact script order', async () => {
    const html = await renderView('index', {}, ctx)
    const scripts = [...html.matchAll(/<script type="text\/javascript" src="([^"]+)"/g)].map((m) => m[1])
    expect(scripts.slice(0, 5)).toEqual([
      '/js/app.js',
      '/lib/jquery-3.5.1.min.js',
      '/lib/sweetalert.min.js',
      '/lib/bootbox.min.js',
      '/js/datatables.js',
    ])
  })

  it('matches the oracle page chrome (sidebar + csrf token wiring)', async () => {
    const html = await renderView('index', {}, { ...ctx, csrfToken: '__CSRF_TOKEN__' })
    expect(fixture('http/index/body.html')).toContain(html.slice(0, 200))
    expect(html).toContain('<div class="wrapper" data-csrf="__CSRF_TOKEN__">')
  })
})

/**
 * Render a tiny throwaway template through the real engine + adapter.
 * Uses an isolated renderer so the application view root is untouched.
 */
async function renderInline(template: string, locals: Record<string, unknown> = {}): Promise<string> {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')

  const dir = mkdtempSync(join(tmpdir(), 'digisilat-view-'))
  try {
    writeFileSync(join(dir, 'inline.edge'), template, 'utf8')
    return await createRenderer({ viewsRoot: dir }).renderView('inline', locals, ctx)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
