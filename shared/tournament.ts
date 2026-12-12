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
/* Typed resource API (`/api/tournaments`)                                    */
/* ------------------------------------------------------------------------- */

/** Canonical collection path. Individual rows append `/<id>`. */
export const TOURNAMENTS_API_PATH = '/api/tournaments'

/** Build the URL of one tournament resource. */
export function tournamentApiPath(id: string | number): string {
  return `${TOURNAMENTS_API_PATH}/${encodeURIComponent(String(id))}`
}

/**
 * Everything the edit form and the detail view need, including the logo URLs
 * and the scheduling flags (unlike the list DTO, which deliberately projects
 * only what the list renders).
 */
export const tournamentDetailSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
  is_active: z.number().int().min(0).max(1),
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
  jumlah_gelanggang: z.number().int().nullable(),
  jumlah_pool: z.number().int().nullable(),
})

export type TournamentDetail = z.infer<typeof tournamentDetailSchema>

/**
 * Text fields written by create/update. `tempat`/`waktu` are optional so an
 * operator can leave them blank; the server stores `NULL` for a blank string,
 * matching the legacy ConvertEmptyStringsToNull middleware.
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

export type TournamentWriteInput = z.input<typeof tournamentWriteSchema>
export type TournamentWrite = z.output<typeof tournamentWriteSchema>

/** `POST /api/tournaments` — same fields as create/update. */
export const createTournamentBodySchema = tournamentWriteSchema
export type CreateTournamentBody = z.input<typeof createTournamentBodySchema>

/** `PATCH /api/tournaments/:id` — every text field optional, empty → NULL. */
export const updateTournamentBodySchema = z.strictObject({
  nama: z.string().trim().min(1, 'Nama turnamen wajib diisi.').max(255).optional(),
  tempat: z.string().trim().max(255).nullable().optional(),
  waktu: z.string().trim().max(255).nullable().optional(),
})

export type UpdateTournamentBody = z.infer<typeof updateTournamentBodySchema>

export const tournamentDetailResponseSchema = apiResponseSchema(
  z.strictObject({ tournament: tournamentDetailSchema }),
)

export type TournamentDetailResponse = z.infer<typeof tournamentDetailResponseSchema>

export const tournamentCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)

export type TournamentCommandResponse = z.infer<typeof tournamentCommandResponseSchema>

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
