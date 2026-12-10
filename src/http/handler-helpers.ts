/**
 * Shared helpers for the controller-port handlers in `src/http/handlers/**`.
 *
 * This module deliberately lives **outside** `src/http/handlers/`: `src/app.ts`
 * auto-imports every `.ts` file under that directory as a handler module, so a
 * helpers-only file inside it would be loaded as if it registered routes.
 *
 * The implementations are extracted verbatim from the handler ports they came
 * from. Two families exist because the handlers did not all agree on the exact
 * conversion, and this refactor is behaviour-preserving:
 *
 * - {@link activeTournamentId} uses `Number.isFinite` (admin, undian,
 *   jadwal-tanding),
 * - {@link activeTournamentIdInteger} uses `Number.isInteger` (tanding, seni).
 *
 * The functions differ only for a finite, non-integer id (e.g. `1.5`): the
 * finite variant accepts it, the integer variant rejects it. Unifying them
 * would silently change which handler redirects vs. serves a page, so the
 * difference stays explicit and documented here instead.
 */
import type { FormValue } from './body'
import type { HandlerContext } from './context'

/**
 * Collapse a form/query value to its first scalar.
 *
 * Arrays only appear for repeated or `x[]` fields; the legacy controllers used
 * the first value. `undefined`/`null` and empty arrays both become `null`.
 */
export function scalar(value: FormValue | undefined): string | null {
  if (Array.isArray(value)) return value[0] ?? null
  return value ?? null
}

/**
 * Active tournament id (`Number.isFinite` semantics), or `null` before any
 * tournament is active. Handlers redirect on `null`; they must never
 * dereference it.
 */
export function activeTournamentId(ctx: HandlerContext): number | null {
  const tournament = ctx.activeTournament
  if (!tournament) return null
  const id = Number(tournament.id)
  return Number.isFinite(id) ? id : null
}

/**
 * Active tournament id (`Number.isInteger` semantics), or `null`.
 *
 * Kept separate from {@link activeTournamentId} on purpose: the live-scoring
 * handlers (tanding/seni) have always rejected a fractional id, while the older
 * admin/undian/jadwal handlers have always accepted it. See the module docblock.
 */
export function activeTournamentIdInteger(ctx: HandlerContext): number | null {
  const raw = ctx.activeTournament?.['id']
  const id = typeof raw === 'number' ? raw : Number(raw)
  return Number.isInteger(id) ? id : null
}

/** Merged query+body value (body wins), as `ctx.all()` returns it. */
export function mergedScalar(ctx: HandlerContext, name: string): FormValue | undefined {
  return ctx.all()[name]
}

/**
 * Graceful no-active-tournament response for the admin pages.
 *
 * Legacy controllers dereferenced `request.activeTournament.id` (a 500 when no
 * tournament was active). Plan §6 deviation 7 asks for a redirect to
 * `/tournament` instead; the UI never reaches these pages without an active
 * tournament.
 */
export function requireTournament(ctx: HandlerContext, id: number | null): Response | null {
  return id === null ? ctx.redirect('/tournament') : null
}
