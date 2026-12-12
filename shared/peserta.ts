/**
 * Peserta contracts shared by the `/api/v2/screens/peserta/*` loaders and the
 * React screens that consume them.
 *
 * Source of truth: `docs/ADMIN_PORT_SPEC.md` §5 (the frozen Edge views and the
 * `PesertaController` handlers). The payload names keep the spelling the Edge
 * templates already used (`pesilatList`, `officialList`, `kategoriSeni`,
 * `kontingenList`, …) so a screen body reads like the view it replaces.
 *
 * Every DTO is a **projection**: the list rows expose only `id`, `nama` and the
 * display relations the table prints; selects get `{id, nama}` options; the
 * edit form gets the FK ids it must pre-select. Timestamps, `tournament_id`
 * and the rest of the row never reach the client.
 *
 * `tournament` is nullable by design: with no active tournament the Edge
 * handlers redirect to `/tournament` (`requireTournament`), so the SPA needs to
 * know to do the same client-side instead of dereferencing a missing id.
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'
import { tournamentRowSchema } from './tournament'

/* ------------------------------------------------------------------------- */
/* Endpoint paths                                                             */
/* ------------------------------------------------------------------------- */

/*
 * The `/api/v2` router supports `:param` segments (`deps.params`), so the
 * three list screens share one parameterised endpoint and the two parameterised
 * forms keep the Edge path segments instead of query strings.
 */

/** `GET /api/v2/screens/peserta/list/:type` — one list screen per peserta type (§5.1). */
export const PESERTA_LIST_SCREEN_PATH = '/api/v2/screens/peserta/list/:type'

/** `GET /api/v2/screens/peserta/form/:type` — create form payload (§5.2). */
export const PESERTA_FORM_SCREEN_PATH = '/api/v2/screens/peserta/form/:type'

/** `GET /api/v2/screens/peserta/form/:type/:id` — edit form payload (§5.3). */
export const PESERTA_FORM_EDIT_SCREEN_PATH = '/api/v2/screens/peserta/form/:type/:id'

/** `GET /api/v2/screens/peserta/group-form/:type` — bulk form payload (§5.4/§5.5). */
export const PESERTA_GROUP_FORM_SCREEN_PATH = '/api/v2/screens/peserta/group-form/:type'

/** Build the list-screen URL for a type (`:type` substituted). */
export function pesertaListScreenPath(type: 'tanding' | 'seni' | 'official'): string {
  return PESERTA_LIST_SCREEN_PATH.replace(':type', type)
}

/** Build the create (`id` absent) or edit (`id` present) form URL. */
export function pesertaFormScreenPath(
  type: 'tanding' | 'seni' | 'official',
  id?: string | number | null,
): string {
  if (id === null || id === undefined) {
    return PESERTA_FORM_SCREEN_PATH.replace(':type', type)
  }
  return PESERTA_FORM_EDIT_SCREEN_PATH.replace(':type', type).replace(
    ':id',
    encodeURIComponent(String(id)),
  )
}

/** Build the bulk-form URL for its variant (`tanding` | `seni`). */
export function pesertaGroupFormScreenPath(type: 'tanding' | 'seni'): string {
  return PESERTA_GROUP_FORM_SCREEN_PATH.replace(':type', type)
}

/* ------------------------------------------------------------------------- */
/* Shared primitives                                                          */
/* ------------------------------------------------------------------------- */

/** The three form/list variants the legacy `PesertaController` switches on. */
export const pesertaTypeSchema = z.enum(['tanding', 'seni', 'official'])

export type PesertaType = z.infer<typeof pesertaTypeSchema>

/** A master row as a `<select>` renders it: only the value and label. */
export const pesertaOptionSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type PesertaOption = z.infer<typeof pesertaOptionSchema>

/* ------------------------------------------------------------------------- */
/* List screens (§5.1)                                                        */
/* ------------------------------------------------------------------------- */

/** One tanding athlete row: `{{ pesilat.nama }} / {{ pesilat.kelas.nama }}`. */
export const pesertaTandingRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  // Relations are nullable in the rewrite; Edge printed the literal
  // `undefined` for a broken chain, React renders an empty cell instead.
  kelas: pesertaOptionSchema.nullable(),
  kontingen: pesertaOptionSchema.nullable(),
})

export type PesertaTandingRow = z.infer<typeof pesertaTandingRowSchema>

/** One seni athlete row; the relation key is the legacy camelCase `kategoriSeni`. */
export const pesertaSeniRowSchema = z.strictObject({
  id: z.number().int(),
  // `pesilat_seni.nama` is the one nullable name column (legacy schema).
  nama: z.string().nullable(),
  kategoriSeni: pesertaOptionSchema.nullable(),
  kontingen: pesertaOptionSchema.nullable(),
})

export type PesertaSeniRow = z.infer<typeof pesertaSeniRowSchema>

/** One official row (`officialList` in the Edge view). */
export const pesertaOfficialRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  kontingen: pesertaOptionSchema.nullable(),
  jabatan: pesertaOptionSchema.nullable(),
})

export type PesertaOfficialRow = z.infer<typeof pesertaOfficialRowSchema>

export const pesertaTandingListSchema = z.strictObject({
  tournament: tournamentRowSchema.nullable(),
  pesilatList: z.array(pesertaTandingRowSchema),
})

export type PesertaTandingList = z.infer<typeof pesertaTandingListSchema>

export const pesertaSeniListSchema = z.strictObject({
  tournament: tournamentRowSchema.nullable(),
  pesilatList: z.array(pesertaSeniRowSchema),
})

export type PesertaSeniList = z.infer<typeof pesertaSeniListSchema>

export const pesertaOfficialListSchema = z.strictObject({
  tournament: tournamentRowSchema.nullable(),
  officialList: z.array(pesertaOfficialRowSchema),
})

export type PesertaOfficialList = z.infer<typeof pesertaOfficialListSchema>

export const pesertaTandingListResponseSchema = apiResponseSchema(pesertaTandingListSchema)
export const pesertaSeniListResponseSchema = apiResponseSchema(pesertaSeniListSchema)
export const pesertaOfficialListResponseSchema = apiResponseSchema(pesertaOfficialListSchema)

export type PesertaTandingListResponse = z.infer<typeof pesertaTandingListResponseSchema>
export type PesertaSeniListResponse = z.infer<typeof pesertaSeniListResponseSchema>
export type PesertaOfficialListResponse = z.infer<typeof pesertaOfficialListResponseSchema>

/* ------------------------------------------------------------------------- */
/* Create/edit form (§5.2 / §5.3)                                             */
/* ------------------------------------------------------------------------- */

/**
 * The row the edit form pre-fills from. All four FK columns are present (and
 * null when irrelevant for the served type) so the screen can read the one it
 * needs by `type` without a discriminated union.
 */
export const pesertaEditRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
  kontingen_id: z.number().int().nullable(),
  kelas_id: z.number().int().nullable(),
  kategori_seni_id: z.number().int().nullable(),
  jabatan_id: z.number().int().nullable(),
})

export type PesertaEditRow = z.infer<typeof pesertaEditRowSchema>

/** The four option lists the create/edit form renders (`getKategoriListByType`). */
export const pesertaFormOptionsSchema = z.strictObject({
  kontingenList: z.array(pesertaOptionSchema),
  kelasList: z.array(pesertaOptionSchema),
  seniList: z.array(pesertaOptionSchema),
  jabatanList: z.array(pesertaOptionSchema),
})

export type PesertaFormOptions = z.infer<typeof pesertaFormOptionsSchema>

export const pesertaFormSchema = z.strictObject({
  tournament: tournamentRowSchema.nullable(),
  type: pesertaTypeSchema,
  kontingenList: z.array(pesertaOptionSchema),
  kelasList: z.array(pesertaOptionSchema),
  seniList: z.array(pesertaOptionSchema),
  jabatanList: z.array(pesertaOptionSchema),
  // `null` on create; the row on edit (a missing row is a 404 from the loader).
  pesilat: pesertaEditRowSchema.nullable(),
})

export type PesertaForm = z.infer<typeof pesertaFormSchema>

export const pesertaFormResponseSchema = apiResponseSchema(pesertaFormSchema)

export type PesertaFormResponse = z.infer<typeof pesertaFormResponseSchema>

/* ------------------------------------------------------------------------- */
/* Bulk (group) forms (§5.4 / §5.5)                                           */
/* ------------------------------------------------------------------------- */

/** `/peserta/create-group/:type` — tanding-style rows (`kelas`). */
export const pesertaGroupTandingSchema = z.strictObject({
  tournament: tournamentRowSchema.nullable(),
  type: z.literal('tanding'),
  kontingenList: z.array(pesertaOptionSchema),
  kelasList: z.array(pesertaOptionSchema),
})

export type PesertaGroupTanding = z.infer<typeof pesertaGroupTandingSchema>

/**
 * `/peserta/create-group-seni` — seni rows (`kategori`). The hidden `type` field
 * renders empty on the legacy page (the route has no `:type` param), hence the
 * explicit `null` here.
 */
export const pesertaGroupSeniSchema = z.strictObject({
  tournament: tournamentRowSchema.nullable(),
  type: z.null(),
  kontingenList: z.array(pesertaOptionSchema),
  kategoriList: z.array(pesertaOptionSchema),
})

export type PesertaGroupSeni = z.infer<typeof pesertaGroupSeniSchema>

export const pesertaGroupFormSchema = z.union([pesertaGroupTandingSchema, pesertaGroupSeniSchema])

export type PesertaGroupForm = z.infer<typeof pesertaGroupFormSchema>

export const pesertaGroupFormResponseSchema = apiResponseSchema(pesertaGroupFormSchema)

export type PesertaGroupFormResponse = z.infer<typeof pesertaGroupFormResponseSchema>

/* ------------------------------------------------------------------------- */
/* Typed participants API (`/api/participants`)                               */
/* ------------------------------------------------------------------------- */

/** Canonical collection path; `:type` is `tanding | seni | official`. */
export const PESERTA_API_PATH = '/api/participants'

/** `GET/POST /api/participants/:type`. */
export function pesertaApiCollection(type: PesertaType): string {
  return `${PESERTA_API_PATH}/${type}`
}

/** `GET/PATCH/DELETE /api/participants/:type/:id`. */
export function pesertaApiItem(type: PesertaType, id: string | number): string {
  return `${pesertaApiCollection(type)}/${encodeURIComponent(String(id))}`
}

/** Create-form options (`pesilat: null`). */
export function pesertaApiOptions(type: PesertaType): string {
  return `${pesertaApiCollection(type)}/options`
}

/** Bulk-create endpoint (body carries the members). */
export function pesertaApiGroups(type: 'tanding' | 'seni'): string {
  return `${PESERTA_API_PATH}/groups/${type}`
}

/** Bulk-form options (kontingen + kelas/kategori selects). */
export function pesertaApiGroupOptions(type: 'tanding' | 'seni'): string {
  return `${PESERTA_API_PATH}/groups/${type}/options`
}

/** One written participant, projected for the client. */
export const pesertaResourceSchema = z.strictObject({
  id: z.number().int(),
  type: pesertaTypeSchema,
  nama: z.string().nullable(),
  kontingen_id: z.number().int().nullable(),
  kelas_id: z.number().int().nullable(),
  kategori_seni_id: z.number().int().nullable(),
  jabatan_id: z.number().int().nullable(),
})

export type PesertaResource = z.infer<typeof pesertaResourceSchema>

export const pesertaResourceResponseSchema = apiResponseSchema(
  z.strictObject({ peserta: pesertaResourceSchema }),
)

export type PesertaResourceResponse = z.infer<typeof pesertaResourceResponseSchema>

/**
 * Create/update body. Which relation is required depends on the `:type` path
 * segment, so that check lives in the service (it can return the field error).
 * A missing/blank select is `null`, never `''` or `0`.
 */
export const pesertaWriteBodySchema = z.strictObject({
  nama: z.string().trim().min(1, 'Nama wajib diisi.').max(255, 'Nama terlalu panjang.'),
  kontingen_id: z.number().int().positive().nullable().optional(),
  kelas_id: z.number().int().positive().nullable().optional(),
  kategori_seni_id: z.number().int().positive().nullable().optional(),
  jabatan_id: z.number().int().positive().nullable().optional(),
})

export type PesertaWriteBody = z.infer<typeof pesertaWriteBodySchema>

/** `POST /api/participants/groups/:type` — one kontingen, ordered members. */
export const pesertaGroupWriteBodySchema = z.strictObject({
  kontingen_id: z.number().int().positive(),
  members: z
    .array(
      z.strictObject({
        nama: z.string().trim().min(1, 'Nama wajib diisi.').max(255),
        kelas_id: z.number().int().positive().nullable().optional(),
        kategori_seni_id: z.number().int().positive().nullable().optional(),
      }),
    )
    .min(1, 'Minimal satu peserta.'),
})

export type PesertaGroupWriteBody = z.infer<typeof pesertaGroupWriteBodySchema>

export const pesertaGroupResultSchema = z.strictObject({
  inserted: z.number().int().min(0),
  participants: z.array(
    z.strictObject({ id: z.number().int(), nama: z.string().nullable() }),
  ),
})

export type PesertaGroupResult = z.infer<typeof pesertaGroupResultSchema>

export const pesertaGroupResultResponseSchema = apiResponseSchema(pesertaGroupResultSchema)

export type PesertaGroupResultResponse = z.infer<typeof pesertaGroupResultResponseSchema>

export const pesertaCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)

export type PesertaCommandResponse = z.infer<typeof pesertaCommandResponseSchema>

/** Any of the three list payloads, for a `:type`-parameterised route. */
export const pesertaAnyListResponseSchema = apiResponseSchema(
  z.union([pesertaTandingListSchema, pesertaSeniListSchema, pesertaOfficialListSchema]),
)
