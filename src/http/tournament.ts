/**
 * `App/Middleware/TournamentHelper` parity (docs/audit/01-http-routes.md §2):
 * every matched request loads the single tournament with `is_active = 1` and
 * exposes it as `request.activeTournament` / the shared `activeTournament` view
 * global.
 *
 * Deliberate differences:
 * - the loader never throws: a missing database/table/row yields `null` (the
 *   legacy app crashed with a 500, plan §6 deviation 7; views already tolerate
 *   null, see the captured `index-no-tournament` fixture),
 * - the connection is opened read-only and reused; it is re-opened if the DB
 *   file appears later (importer running after boot) or is replaced.
 *
 * Handlers that *need* an active tournament must handle `null` themselves
 * (typically redirect to `/tournament`); this module only supplies the value.
 */
import { Database } from 'bun:sqlite'
import { existsSync } from 'node:fs'
import { config } from '../config'

export type TournamentRow = Record<string, unknown>

let connection: Database | null = null
let connectionPath: string | null = null
let lastLoggedError: string | null = null

function closeConnection(): void {
  if (!connection) return
  try {
    connection.close()
  } catch {
    // The database may already be closed; nothing to do.
  }
  connection = null
  connectionPath = null
}

function getConnection(): Database | null {
  const path = config.paths.dbFile
  if (!existsSync(path)) {
    closeConnection()
    return null
  }

  if (connection && connectionPath === path) return connection

  closeConnection()
  try {
    connection = new Database(path, { readonly: true })
    connectionPath = path
    return connection
  } catch (error) {
    connection = null
    connectionPath = null
    logOnce(error)
    return null
  }
}

function logOnce(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  if (message === lastLoggedError) return
  lastLoggedError = message
  console.warn(`[tournament] cannot read active tournament: ${message}`)
}

/**
 * The active tournament row (snake_case columns, exactly what Lucid returned and
 * what the Edge templates dereference) or `null` when none is active.
 */
export function getActiveTournament(): TournamentRow | null {
  const db = getConnection()
  if (!db) return null

  try {
    const row = db
      .query(
        'SELECT * FROM tournament WHERE is_active = 1 ORDER BY is_active DESC, id ASC LIMIT 1',
      )
      .get()
    return (row as TournamentRow | null) ?? null
  } catch (error) {
    // Missing table (DB not imported yet) or a transient lock: behave like the
    // "no active tournament" case instead of taking the whole server down.
    closeConnection()
    logOnce(error)
    return null
  }
}

/** Close the cached connection (tests / shutdown). */
export function closeActiveTournamentConnection(): void {
  closeConnection()
  lastLoggedError = null
}
