/**
 * Semantics lock for `src/http/handler-helpers.ts` (Phase 1, H9).
 *
 * The helpers were extracted from five handler modules that did not all agree on
 * the exact id conversion: `activeTournamentId` uses `Number.isFinite`,
 * `activeTournamentIdInteger` uses `Number.isInteger`. These tests pin both down
 * so a future "cleanup" cannot silently unify them and change which live-scoring
 * handler redirects on a fractional id.
 */
import { describe, expect, it } from 'bun:test'
import {
  activeTournamentId,
  activeTournamentIdInteger,
  mergedScalar,
  requireTournament,
  scalar,
} from '../../src/http/handler-helpers'
import type { HandlerContext } from '../../src/http/context'

/** Minimal stub: only the members each helper actually reads. */
function contextStub(overrides: Partial<HandlerContext>): HandlerContext {
  return overrides as unknown as HandlerContext
}

function tournamentContext(activeTournament: Record<string, unknown> | null): HandlerContext {
  return contextStub({ activeTournament } as Partial<HandlerContext>)
}

describe('scalar', () => {
  it('returns the first value of arrays and passes scalars through', () => {
    expect(scalar('a')).toBe('a')
    expect(scalar(['a', 'b'])).toBe('a')
    expect(scalar([null, 'b'])).toBeNull()
    expect(scalar([])).toBeNull()
  })

  it('maps undefined/null to null', () => {
    expect(scalar(undefined)).toBeNull()
    expect(scalar(null)).toBeNull()
  })
})

describe('activeTournamentId (finite semantics)', () => {
  it('accepts integer, numeric-string and fractional ids', () => {
    expect(activeTournamentId(tournamentContext({ id: 3 }))).toBe(3)
    expect(activeTournamentId(tournamentContext({ id: '3' }))).toBe(3)
    expect(activeTournamentId(tournamentContext({ id: '1.5' }))).toBe(1.5)
  })

  it('returns null for no tournament or a non-numeric id', () => {
    expect(activeTournamentId(tournamentContext(null))).toBeNull()
    expect(activeTournamentId(tournamentContext({ id: 'abc' }))).toBeNull()
  })
})

describe('activeTournamentIdInteger (integer semantics)', () => {
  it('matches the finite helper for real ids', () => {
    expect(activeTournamentIdInteger(tournamentContext({ id: 3 }))).toBe(3)
    expect(activeTournamentIdInteger(tournamentContext({ id: '3' }))).toBe(3)
  })

  it('rejects a fractional id the finite helper accepts', () => {
    expect(activeTournamentId(tournamentContext({ id: '1.5' }))).toBe(1.5)
    expect(activeTournamentIdInteger(tournamentContext({ id: '1.5' }))).toBeNull()
    expect(activeTournamentIdInteger(tournamentContext({ id: 1.5 }))).toBeNull()
  })

  it('returns null for no tournament or a non-numeric id', () => {
    expect(activeTournamentIdInteger(tournamentContext(null))).toBeNull()
    expect(activeTournamentIdInteger(tournamentContext({ id: 'abc' }))).toBeNull()
  })
})

describe('mergedScalar', () => {
  it('reads the merged (body-wins) map by name', () => {
    const ctx = contextStub({ all: () => ({ printed_url: '/x?for_printed=1', kelas: ['1', '2'] }) })
    expect(mergedScalar(ctx, 'printed_url')).toBe('/x?for_printed=1')
    expect(mergedScalar(ctx, 'kelas')).toEqual(['1', '2'])
    expect(mergedScalar(ctx, 'missing')).toBeUndefined()
  })
})

describe('requireTournament', () => {
  const redirecting = contextStub({
    redirect: (location: string) => new Response(null, { status: 302, headers: { location } }),
  })

  it('redirects to /tournament when the id is null', () => {
    const response = requireTournament(redirecting, null)
    expect(response?.status).toBe(302)
    expect(response?.headers.get('location')).toBe('/tournament')
  })

  it('returns null when an id is present (handler continues)', () => {
    expect(requireTournament(redirecting, 7)).toBeNull()
  })
})
