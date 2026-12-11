/**
 * Tournament contracts shared by `GET /api/v2/screens/tournaments` and the
 * React screen that consumes it.
 *
 * The DTO is deliberately a *projection* of the `tournament` row, not the row:
 * only the columns the tournament list screen renders are exposed, in the
 * legacy snake_case spelling the UI already uses (`is_active` is the SQLite
 * integer 0/1, exactly like the legacy JSON).
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'

/**
 * One tournament in the list. Strict: the screen receives exactly these five
 * fields and nothing else (no logos, no scheduling flags, no timestamps).
 */
export const tournamentRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  // `is_active` is INTEGER 0/1 in SQLite (CHECKed by the schema), not boolean.
  is_active: z.number().int().min(0).max(1),
  // Scheduling flags drive the legacy sidebar conditional links (Jadwal/Rekap).
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
})

export type TournamentRow = z.infer<typeof tournamentRowSchema>

/** The screen-shaped data payload (`schedule` order: ascending `id`). */
export const tournamentListSchema = z.strictObject({
  tournaments: z.array(tournamentRowSchema),
})

export type TournamentList = z.infer<typeof tournamentListSchema>

/** Full success envelope for `GET /api/v2/screens/tournaments`. */
export const tournamentListResponseSchema = apiResponseSchema(tournamentListSchema)

export type TournamentListResponse = z.infer<typeof tournamentListResponseSchema>

/* ------------------------------------------------------------------------- */
/* Edit screen                                                                */
/* ------------------------------------------------------------------------- */

/**
 * `GET /api/v2/screens/tournament/form/:id` (Edge `/tournament/edit/:id`).
 *
 * The edit form needs the current values plus the two logo URLs; the handler
 * treats a missing `url_logo_n` as "replace", so the screen has to know which
 * logos exist before it can render the hidden keep-logo inputs.
 */
export const TOURNAMENT_EDIT_SCREEN_PATH = '/api/v2/screens/tournament/form/:id'

/** Build the edit-screen URL (`:id` substituted, URI-encoded). */
export function tournamentEditScreenPath(id: string | number): string {
  return TOURNAMENT_EDIT_SCREEN_PATH.replace(':id', encodeURIComponent(String(id)))
}

export const tournamentEditRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
})

export type TournamentEditRow = z.infer<typeof tournamentEditRowSchema>

/** Data payload: the row the edit screen pre-fills from. */
export const tournamentEditPayloadSchema = z.strictObject({
  tournament: tournamentEditRowSchema,
})

export type TournamentEditPayload = z.infer<typeof tournamentEditPayloadSchema>

/** Full success envelope for `GET /api/v2/screens/tournament/form/:id`. */
export const tournamentEditResponseSchema = apiResponseSchema(tournamentEditPayloadSchema)

export type TournamentEditResponse = z.infer<typeof tournamentEditResponseSchema>
