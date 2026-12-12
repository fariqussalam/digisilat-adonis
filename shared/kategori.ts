/**
 * Kategori contracts shared by the `/api/v2/screens/*` loaders and the React
 * screens that consume them.
 *
 * The index page has two payload shapes, exactly like `KategoriController.index`:
 * - `typeList` — the KONTINGEN and KELAS master tables, in the domain order, with
 *   the display `name` the Edge template printed (`Daftar {{type.name}}`),
 * - `kategoriSeniList` — the seni categories with their `jenis`.
 *
 * `tournament` is nullable by design: the Edge handler redirects to
 * `/tournament` when no tournament is active (`requireTournament`), so the DTO
 * has to tell the SPA to do the same instead of dereferencing a missing id.
 *
 * The DTOs are projections: only `id`, `nama` and (for seni) `jenis` reach the
 * client, so timestamps/FKs cannot leak into the React tables.
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'
import { tournamentRowSchema } from './tournament'

/* ------------------------------------------------------------------------- */
/* Index screen                                                               */
/* ------------------------------------------------------------------------- */

/** `GET /api/v2/screens/kategori` (active tournament). */
export const KATEGORI_SCREEN_PATH = '/api/v2/screens/kategori'

/** One KONTINGEN/KELAS master row as the category table renders it. */
export const kategoriMasterRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type KategoriMasterRow = z.infer<typeof kategoriMasterRowSchema>

/** One editable master table: `{ type, name, list }` (legacy `typeList`). */
export const kategoriTypeGroupSchema = z.strictObject({
  type: z.enum(['KONTINGEN', 'KELAS', 'JABATAN']),
  name: z.string(),
  list: z.array(kategoriMasterRowSchema),
})

export type KategoriTypeGroup = z.infer<typeof kategoriTypeGroupSchema>

export const kategoriSeniJenisSchema = z.enum(['TUNGGAL', 'GANDA', 'REGU'])

export type KategoriSeniJenis = z.infer<typeof kategoriSeniJenisSchema>

/** One `kategori_seni` row: the table adds a `Jenis` column. */
export const kategoriSeniRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: kategoriSeniJenisSchema,
})

export type KategoriSeniRow = z.infer<typeof kategoriSeniRowSchema>

/** Data payload of the index screen (same order as `KategoriController.index`). */
export const kategoriListSchema = z.strictObject({
  /** Active tournament header; `null` ⇒ the SPA redirects to `/tournament`. */
  tournament: tournamentRowSchema.nullable(),
  typeList: z.array(kategoriTypeGroupSchema),
  kategoriSeniList: z.array(kategoriSeniRowSchema),
})

export type KategoriList = z.infer<typeof kategoriListSchema>

/** Full success envelope for `GET /api/v2/screens/kategori`. */
export const kategoriListResponseSchema = apiResponseSchema(kategoriListSchema)

export type KategoriListResponse = z.infer<typeof kategoriListResponseSchema>

/* ------------------------------------------------------------------------- */
/* Kategori seni edit screen                                                  */
/* ------------------------------------------------------------------------- */

/** `GET /api/v2/screens/kategori-seni/form/:id` (Edge `:id` path segment). */
export const KATEGORI_SENI_EDIT_SCREEN_PATH = '/api/v2/screens/kategori-seni/form/:id'

/** Build the edit-screen URL (`:id` substituted, URI-encoded). */
export function kategoriSeniEditScreenPath(id: string | number): string {
  return KATEGORI_SENI_EDIT_SCREEN_PATH.replace(':id', encodeURIComponent(String(id)))
}

/** The `kategori_seni` row the edit form pre-fills from (no timestamps/FKs). */
export const kategoriSeniEditRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: kategoriSeniJenisSchema,
})

export type KategoriSeniEditRow = z.infer<typeof kategoriSeniEditRowSchema>

/** Data payload of the kategori-seni edit screen. */
export const kategoriSeniEditPayloadSchema = z.strictObject({
  kategori: kategoriSeniEditRowSchema,
})

export type KategoriSeniEditPayload = z.infer<typeof kategoriSeniEditPayloadSchema>

/** Full success envelope for `GET /api/v2/screens/kategori-seni/form/:id`. */
export const kategoriSeniEditResponseSchema = apiResponseSchema(kategoriSeniEditPayloadSchema)

export type KategoriSeniEditResponse = z.infer<typeof kategoriSeniEditResponseSchema>

/* ------------------------------------------------------------------------- */
/* Typed category resource API (`/api/categories`)                            */
/* ------------------------------------------------------------------------- */

/** Canonical collection path; a row is `/api/categories/:type/:id`. */
export const KATEGORI_API_PATH = '/api/categories'

/** The four master tables the legacy `type` field selected. */
export const kategoriTypeSchema = z.enum(['KONTINGEN', 'KELAS', 'SENI', 'JABATAN'])

export type KategoriType = z.infer<typeof kategoriTypeSchema>

/** `GET /api/categories/:type/:id` and every write response. */
export const kategoriResourceSchema = z.strictObject({
  id: z.number().int(),
  type: kategoriTypeSchema,
  nama: z.string(),
  /** Only meaningful for `SENI`; always `null` for the other tables. */
  jenis: kategoriSeniJenisSchema.nullable(),
})

export type KategoriResource = z.infer<typeof kategoriResourceSchema>

export const kategoriResourceResponseSchema = apiResponseSchema(
  z.strictObject({ kategori: kategoriResourceSchema }),
)

export type KategoriResourceResponse = z.infer<typeof kategoriResourceResponseSchema>

/**
 * Create/update body. `jenis` is required for `SENI` and rejected for the
 * other tables (the legacy UI never sent it there).
 */
export const kategoriWriteBodySchema = z
  .strictObject({
    type: kategoriTypeSchema,
    nama: z.string().trim().min(1, 'Nama wajib diisi.').max(255, 'Nama terlalu panjang.'),
    jenis: kategoriSeniJenisSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.type === 'SENI' && value.jenis === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['jenis'],
        message: 'Jenis kategori seni wajib diisi.',
      })
    }
    if (value.type !== 'SENI' && value.jenis !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['jenis'],
        message: 'Jenis hanya berlaku untuk kategori seni.',
      })
    }
  })

export type KategoriWriteBody = z.input<typeof kategoriWriteBodySchema>

export const kategoriCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)

export type KategoriCommandResponse = z.infer<typeof kategoriCommandResponseSchema>
