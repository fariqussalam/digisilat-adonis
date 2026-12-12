/**
 * Undian (`/turnamen/:tid/undian/tanding`, `.../undian/seni`, `.../undian/bagan`)
 * contracts shared by the API routes and the React screens.
 *
 * The DTOs are the page locals the screens render, with three
 * deliberate projections:
 * - the selected filter is the raw query string (compared with the option ids
 *   as strings);
 * - athlete rows only expose the fields the table and the bracket use
 *   (`nomor_undian` is normalised to a draw number or `'-'`, and relation rows
 *   shrink to `{id, nama}` / `{id, nama, jenis}`);
 * - the optional fields are *branch-dependent*, so the React screen can tell
 *   "class not picked" (`pesilatList` missing) from "class picked but empty"
 *   (`pesilatList: []`).
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'
import { kategoriSeniJenisSchema } from './kategori'

/* ------------------------------------------------------------------------- */
/* Shared projections                                                         */
/* ------------------------------------------------------------------------- */

/** The tournament in the URL, as far as these screens render it. */
export const undianTournamentSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type UndianTournament = z.infer<typeof undianTournamentSchema>

/** One `kelas` dropdown option (`value=k.id`, label `k.nama`). */
export const undianKelasOptionSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type UndianKelasOption = z.infer<typeof undianKelasOptionSchema>

/** One `kategori_seni` dropdown option (`jenis` is kept for parity). */
export const undianKategoriSeniOptionSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: kategoriSeniJenisSchema,
})

export type UndianKategoriSeniOption = z.infer<typeof undianKategoriSeniOptionSchema>

/** The `kelas`/`kategori_seni` relation a table row prints. */
export const undianRelationSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type UndianRelation = z.infer<typeof undianRelationSchema>

/**
 * `peserta.nomor_undian`: the draw number, or `'-'` when the athlete has no
 * slot or no draw row exists.
 */
export const undianNomorSchema = z.union([z.number().int(), z.literal('-')])

export type UndianNomor = z.infer<typeof undianNomorSchema>

/** The draw row projection (no timestamps). */
export const undianRowSchema = z.strictObject({
  id: z.number().int(),
  type: z.enum(['tanding', 'seni']),
  tournament_id: z.number().int(),
  kelas_id: z.number().int().nullable(),
  kategori_seni_id: z.number().int().nullable(),
  draw_count: z.number().int(),
  is_locked: z.number().int().min(0).max(1),
})

export type UndianRow = z.infer<typeof undianRowSchema>

/* ------------------------------------------------------------------------- */
/* Tanding draw page                                                        */
/* ------------------------------------------------------------------------- */

/**
 * One row of the `Daftar Pesilat` table. `kelas`/`kontingen` are nullable
 * because a relation can dangle in seeded data.
 */
export const undianTandingPesilatSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  nomor_undian: undianNomorSchema,
  kelas: undianRelationSchema.nullable(),
  kontingen: undianRelationSchema.nullable(),
})

export type UndianTandingPesilat = z.infer<typeof undianTandingPesilatSchema>

/**
 * Page locals of `UndianController.tanding`.
 *
 * Branch contract (mirrors `getUndianTandingPage`):
 * - no `kelas`: `{ tournament, kelasList }`;
 * - `kelas` picked: adds `kelas`, `pesilatList`, `undian` (null when there is
 *   no draw row), `pesilatNamaList`, `jumlahPeserta`;
 * - after a draw, each athlete has a draw number.
 */
export const undianTandingPageSchema = z.strictObject({
  tournament: undianTournamentSchema,
  kelasList: z.array(undianKelasOptionSchema),
  kelas: z.string().optional(),
  pesilatList: z.array(undianTandingPesilatSchema).optional(),
  undian: undianRowSchema.nullable().optional(),
  pesilatNamaList: z.array(z.string()).optional(),
  jumlahPeserta: z.number().int().nonnegative().optional(),
})

export type UndianTandingPage = z.infer<typeof undianTandingPageSchema>

export const undianTandingResponseSchema = apiResponseSchema(undianTandingPageSchema)

export type UndianTandingResponse = z.infer<typeof undianTandingResponseSchema>

/* ------------------------------------------------------------------------- */
/* Seni draw page                                                          */
/* ------------------------------------------------------------------------- */

/** One row of the seni draw table (`nama` is nullable in the schema). */
export const undianSeniPesilatSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
  nomor_undian: undianNomorSchema,
  kategoriSeni: undianKategoriSeniOptionSchema.nullable(),
  kontingen: undianRelationSchema.nullable(),
})

export type UndianSeniPesilat = z.infer<typeof undianSeniPesilatSchema>

/** Page locals of `UndianController.seni` (same branches as tanding). */
export const undianSeniPageSchema = z.strictObject({
  tournament: undianTournamentSchema,
  kategoriSeniList: z.array(undianKategoriSeniOptionSchema),
  kategori: z.string().optional(),
  pesilatList: z.array(undianSeniPesilatSchema).optional(),
  undian: undianRowSchema.nullable().optional(),
  pesilatNamaList: z.array(z.string()).optional(),
  jumlahPeserta: z.number().int().nonnegative().optional(),
})

export type UndianSeniPage = z.infer<typeof undianSeniPageSchema>

export const undianSeniResponseSchema = apiResponseSchema(undianSeniPageSchema)

export type UndianSeniResponse = z.infer<typeof undianSeniResponseSchema>

/* ------------------------------------------------------------------------- */
/* Typed draw API (`/api/turnamen/:tid/draws`)                                */
/* ------------------------------------------------------------------------- */

export const undianTypeSchema = z.enum(['tanding', 'seni'])

export type UndianType = z.infer<typeof undianTypeSchema>

/** `POST .../draws` — randomise one class/category of the tournament in the URL. */
export const drawBodySchema = z.strictObject({
  type: undianTypeSchema,
  kategori_id: z.number().int().positive(),
})

export type DrawBody = z.infer<typeof drawBodySchema>

/** One undian row, enough for the screen to navigate after locking. */
export const undianResourceSchema = z.strictObject({
  id: z.number().int(),
  type: undianTypeSchema,
  kelas_id: z.number().int().nullable(),
  kategori_seni_id: z.number().int().nullable(),
  is_locked: z.number().int().min(0).max(1),
})

export type UndianResource = z.infer<typeof undianResourceSchema>

export const drawResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true), undian: undianResourceSchema }),
)

export type DrawResponse = z.infer<typeof drawResponseSchema>

export const undianLockResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true), undian: undianResourceSchema }),
)

export type UndianLockResponse = z.infer<typeof undianLockResponseSchema>
