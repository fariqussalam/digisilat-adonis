/**
 * Tournament contracts shared by `/api/turnamen` and the React screens that
 * consume it.
 *
 * The list DTO is a *projection* of the `tournament` row, not the row: only the
 * columns the tournament list screen renders are exposed, in the legacy
 * snake_case spelling the UI already uses.
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'

/**
 * One tournament in the list. Strict: the screen receives exactly these seven
 * fields and nothing else (no logos, no timestamps).
 */
export const tournamentRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  // Scheduling flags drive the sidebar conditional links (Jadwal/Rekap).
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
})

export type TournamentRow = z.infer<typeof tournamentRowSchema>

/** The screen-shaped data payload (`schedule` order: ascending `id`). */
export const tournamentListSchema = z.strictObject({
  tournaments: z.array(tournamentRowSchema),
})

export type TournamentList = z.infer<typeof tournamentListSchema>

/** Full success envelope for `GET /api/turnamen`. */
export const tournamentListResponseSchema = apiResponseSchema(tournamentListSchema)

export type TournamentListResponse = z.infer<typeof tournamentListResponseSchema>

/**
 * Everything the edit form and the detail view need, including the logo URLs
 * and the scheduling counters (unlike the list DTO).
 */
export const tournamentDetailSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
  jumlah_gelanggang: z.number().int().nullable(),
  jumlah_pool: z.number().int().nullable(),
})

export type TournamentDetail = z.infer<typeof tournamentDetailSchema>

/**
 * Text fields written by create. `tempat`/`waktu` are optional so an operator
 * can leave them blank; the server stores `NULL` for a blank string, matching
 * the legacy ConvertEmptyStringsToNull middleware.
 */
export const tournamentWriteSchema = z.strictObject({
  nama: z.string().trim().min(1, 'Nama turnamen wajib diisi.').max(255, 'Nama turnamen terlalu panjang.'),
  tempat: z
    .string()
    .trim()
    .max(255, 'Tempat terlalu panjang.')
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value)),
  waktu: z
    .string()
    .trim()
    .max(255, 'Waktu terlalu panjang.')
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value)),
})

export type TournamentWrite = z.output<typeof tournamentWriteSchema>

/** `POST /api/turnamen`: same fields as the legacy create form. */
export const createTournamentBodySchema = tournamentWriteSchema
export type CreateTournamentBody = z.input<typeof createTournamentBodySchema>

/** `PATCH /api/turnamen/:tid`: every text field optional; blank stores NULL. */
export const updateTournamentBodySchema = z.strictObject({
  nama: z.string().trim().min(1, 'Nama turnamen wajib diisi.').max(255).optional(),
  tempat: z.string().trim().max(255).nullable().optional(),
  waktu: z.string().trim().max(255).nullable().optional(),
})

export type UpdateTournamentBody = z.infer<typeof updateTournamentBodySchema>

/** `GET/POST/PATCH /api/turnamen/:tid` envelope: `{ data: { tournament } }`. */
export const tournamentDetailResponseSchema = apiResponseSchema(
  z.strictObject({ tournament: tournamentDetailSchema }),
)

export type TournamentDetailResponse = z.infer<typeof tournamentDetailResponseSchema>

/** `DELETE`, `POST /seed` and `POST /clear-data` envelope. */
export const tournamentCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)

export type TournamentCommandResponse = z.infer<typeof tournamentCommandResponseSchema>
