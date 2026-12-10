/**
 * The strongest possible statement of "the UI stays the same": the legacy
 * rendered page for `/` (captured from the Adonis oracle) must be reproduced
 * byte-for-byte by the Bun view adapter.
 *
 * `fixtures/legacy/http/index/body.html` was captured with the seeded DB
 * (tournament 5 "Pra Porda 2021" active) and with CSRF tokens normalised to
 * `__CSRF_TOKEN__`, which is exactly the token this test feeds the adapter.
 */
import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderView } from '../../src/views/index'

const root = join(import.meta.dir, '..', '..')

function fixture(rel: string): string {
  return readFileSync(join(root, 'fixtures/legacy', rel), 'utf8')
}

function activeTournament(): Record<string, unknown> {
  const seed = JSON.parse(fixture('db/seed.json')) as {
    tournament: Record<string, unknown>[]
  }
  const active = seed.tournament.find((t) => t.is_active === 1 || t.is_active === true)
  if (!active) throw new Error('seed fixture has no active tournament')
  return active
}

describe('index page parity', () => {
  it('renders / byte-identically to the legacy oracle capture', async () => {
    const html = await renderView('index', {}, {
      csrfToken: '__CSRF_TOKEN__',
      url: '/',
      activeTournament: activeTournament(),
    })

    expect(html).toBe(fixture('http/index/body.html'))
  })

  it('reproduces the oracle when no tournament is active (badge prints "undefined")', async () => {
    // Captured from the live Adonis oracle with `UPDATE tournament SET is_active = 0`.
    // The legacy `@if(activeTournament != null)` guard cannot distinguish a null
    // local from an absent one (edge resolves both to ''), so the badge renders
    // "Turnamen : undefined" and the sidebar shows both schedule CTAs. This is a
    // legacy quirk we preserve rather than "fix", because the markup is frozen.
    const html = await renderView('index', {}, {
      csrfToken: '__CSRF_TOKEN__',
      url: '/',
      activeTournament: null,
    })

    expect(html).toBe(readFileSync(join(import.meta.dir, 'fixtures/index-no-tournament.html'), 'utf8'))
  })
})
