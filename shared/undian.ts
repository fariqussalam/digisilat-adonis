/**
 * Undian (`/undian/tanding`, `/undian/seni`, `/undian/bagan`) contracts shared
 * by the `/api/v2/screens/*` loaders and the React screens.
 *
 * The DTOs mirror the Edge page locals (`src/domain/undian.ts`), with three
 * deliberate projections:
 * - the selected filter is the raw query string, exactly like the Edge template
 *   compared `k.id == kelas` (loose string/number equality);
 * - athlete rows only expose the fields the table and the bracket use
 *   (`nomor_undian` is normalised to a draw number or `'-'`, and relation rows
 *   shrink to `{id, nama}` / `{id, nama, jenis}`);
 * - the optional fields are *branch-dependent*: the loader keeps the legacy
 *   three render branches, so the React screen can tell "class not picked"
 *   (`pesilatList` missing) from "class picked but empty" (`pesilatList: []`).
 *
 * `GET /api/v2/screens/undian/bagan` returns the `TEMPLATE_BAGAN` setting text
 * the handler read (`src/http/handlers/undian.ts:66-70`); the gallery parses it
 * client-side, like the legacy `initContohBagan` parsed `/template-bagan.json`.
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'
import { kategoriSeniJenisSchema } from './kategori'

/* ------------------------------------------------------------------------- */
/* Paths                                                                      */
/* ------------------------------------------------------------------------- */

/** `GET /api/v2/screens/undian/tanding?kelas=<id>` */
export const UNDIAN_TANDING_SCREEN_PATH = '/api/v2/screens/undian/tanding'

/** `GET /api/v2/screens/undian/seni?kategori=<id>` */
export const UNDIAN_SENI_SCREEN_PATH = '/api/v2/screens/undian/seni'

/** `GET /api/v2/screens/undian/bagan` */
export const UNDIAN_BAGAN_SCREEN_PATH = '/api/v2/screens/undian/bagan'

/* ------------------------------------------------------------------------- */
/* Shared projections                                                         */
/* ------------------------------------------------------------------------- */

/** The active tournament, as far as these screens render it. */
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
 * `peserta.nomor_undian` as the Edge view rendered it (`@set`): the draw
 * number, or `'-'` when the athlete has no slot / no draw row exists.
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
/* `/undian/tanding`                                                          */
/* ------------------------------------------------------------------------- */

/**
 * One row of the `Daftar Pesilat` table. `kelas`/`kontingen` are nullable
 * because the legacy view dereferenced them directly and the clean schema can
 * hold a dangling relation in seeded data.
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
 * - draw row present: adds `templateBagan` (the raw setting text, possibly
 *   `null` when the setting is missing) and every row has a real
 *   `nomor_undian`.
 */
export const undianTandingPageSchema = z.strictObject({
  tournament: undianTournamentSchema,
  kelasList: z.array(undianKelasOptionSchema),
  kelas: z.string().optional(),
  pesilatList: z.array(undianTandingPesilatSchema).optional(),
  undian: undianRowSchema.nullable().optional(),
  pesilatNamaList: z.array(z.string()).optional(),
  jumlahPeserta: z.number().int().nonnegative().optional(),
  templateBagan: z.string().nullable().optional(),
})

export type UndianTandingPage = z.infer<typeof undianTandingPageSchema>

export const undianTandingResponseSchema = apiResponseSchema(undianTandingPageSchema)

export type UndianTandingResponse = z.infer<typeof undianTandingResponseSchema>

/* ------------------------------------------------------------------------- */
/* `/undian/seni`                                                            */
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
  templateBagan: z.string().nullable().optional(),
})

export type UndianSeniPage = z.infer<typeof undianSeniPageSchema>

export const undianSeniResponseSchema = apiResponseSchema(undianSeniPageSchema)

export type UndianSeniResponse = z.infer<typeof undianSeniResponseSchema>

/* ------------------------------------------------------------------------- */
/* `/undian/bagan`                                                           */
/* ------------------------------------------------------------------------- */

/**
 * `UndianController.bagan` locals: the active tournament plus the raw
 * `TEMPLATE_BAGAN` setting text (`null` when the setting is missing).
 */
export const undianBaganPageSchema = z.strictObject({
  tournament: undianTournamentSchema,
  templateBagan: z.string().nullable(),
})

export type UndianBaganPage = z.infer<typeof undianBaganPageSchema>

export const undianBaganResponseSchema = apiResponseSchema(undianBaganPageSchema)

export type UndianBaganResponse = z.infer<typeof undianBaganResponseSchema>

/* ------------------------------------------------------------------------- */
/* Bracket template (`settings.TEMPLATE_BAGAN` / `/template-bagan.json`)      */
/* ------------------------------------------------------------------------- */

/**
 * `{brackets: {"<n>": {jumlah, data: {teams, results?}}}}`.
 *
 * `teams` is the jquery.bracket *first round*: one `[teamA, teamB]` pair per
 * match, each side `"Undian:<nomor_undian>"` or `null` (a bye). The plugin
 * synthesises the later rounds from these; `results` drives the renderer's
 * scores, which the migration keeps read-only/empty.
 */
export const bracketTemplateSideSchema = z.string().nullable()

export const bracketTemplateEntrySchema = z.strictObject({
  jumlah: z.number().int().positive(),
  data: z.strictObject({
    teams: z.array(z.array(bracketTemplateSideSchema)),
    results: z.array(z.unknown()).optional(),
  }),
})

export type BracketTemplateEntry = z.infer<typeof bracketTemplateEntrySchema>

export const bracketTemplateSchema = z.strictObject({
  brackets: z.record(z.string(), bracketTemplateEntrySchema),
})

export type BracketTemplate = z.infer<typeof bracketTemplateSchema>

/* ------------------------------------------------------------------------- */
/* Typed draw API (`/api/draws`)                                              */
/* ------------------------------------------------------------------------- */

export const UNDIAN_API_PATH = '/api/draws'

/** Build `/api/draws/:id/<command>` URLs for lock/export. */
export function undianApiCommand(id: string | number, command: 'lock' | 'export'): string {
  return `${UNDIAN_API_PATH}/${encodeURIComponent(String(id))}/${command}`
}

export const undianTypeSchema = z.enum(['tanding', 'seni'])

export type UndianType = z.infer<typeof undianTypeSchema>

/** `POST /api/draws` — randomise one class/category of the active tournament. */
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

/**
 * `POST /api/draws/:id/export` — `filename` is `null` when the class has no
 * bracket sheet (legacy answered an empty 200 and the UI simply did nothing).
 */
export const undianExportResponseSchema = apiResponseSchema(
  z.strictObject({ filename: z.string().nullable() }),
)

export type UndianExportResponse = z.infer<typeof undianExportResponseSchema>
