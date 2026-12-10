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
