/**
 * Handler registry — the seam that lets later phases land controller ports
 * without touching `src/app.ts` (their write scopes intentionally exclude it).
 *
 * Register a handler under the exact legacy route name used by the manifest and
 * by `route('Controller.action')` calls in the frozen templates:
 *
 * ```ts
 * // src/http/handlers/tournament.ts
 * import { registerHandler } from '../registry'
 *
 * registerHandler('TournamentController.index', async (ctx) => {
 *   const tournamentList = await listTournaments()
 *   return ctx.render('tournament.index', { tournamentList })
 * })
 * ```
 *
 * `src/app.ts` auto-discovers every `*.ts` file under `src/http/handlers/` at
 * boot (and before the first request), so adding a file is enough; do not edit
 * the app wiring. Handlers that are still missing return `501 Not Implemented`
 * naming the controller action (never a 500).
 */
import type { Handler } from './context'

const registry = new Map<string, Handler>()

/**
 * Register (or replace) the handler for a legacy `Controller.action` name.
 * Re-registration is allowed and last-wins, which keeps hot reload and tests
 * predictable.
 */
export function registerHandler(name: string, handler: Handler): void {
  if (!name) throw new Error('registerHandler: name must be a non-empty string')
  if (typeof handler !== 'function') {
    throw new Error(`registerHandler: handler for ${name} must be a function`)
  }
  registry.set(name, handler)
}

/** The handler for a route name, or `undefined` when the phase has not landed. */
export function getHandler(name: string): Handler | undefined {
  return registry.get(name)
}

export function hasHandler(name: string): boolean {
  return registry.has(name)
}

/** All registered route names (sorted; used by boot logs and tests). */
export function listHandlers(): string[] {
  return [...registry.keys()].sort()
}

/** Remove every handler (tests; not used by the running app). */
export function clearHandlers(): void {
  registry.clear()
}
