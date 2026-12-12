/**
 * Jadwal + rekap contracts shared by the `/api/v2/screens/*` loaders and the
 * React screens that consume them.
 *
 * The DTOs are *projections* of the domain rows: only the columns the legacy
 * Edge templates actually rendered reach the client, in the legacy snake_case
 * spelling (`nomor_partai`, `nomor_gelanggang`, `alasan_kemenangan`, …). All
 * nested relations are flattened to `{ id, nama }` references so a stray
 * timestamp/FK can never leak into the React tables.
 *
 * The three screen families are:
 * - `jadwal-tanding` — the two schedule tables (`rondePertandinganList` for the
 *   round cards, `gelanggangMap` for the per-venue cards) plus the class filter,
 * - `jadwal-seni` — the appearance table and the per-pool tables,
 * - `seni-jadwal` — the read-only pool print table behind
 *   `/pertandingan/lihat-jadwal/pool/:nomor_pool` (the screen itself lives in
 *   `web/src/screens/live/seni/SeniJadwal.tsx`, owned by the live workstream),
 * - `rekap-juara` / `rekap-medali` / `rekap-medali-seni` — static summaries.
 *
 * `rekap-medali-seni` intentionally answers the documented 501 (plan §6 #6):
 * the legacy route rendered a view that never existed and no seni medal
 * aggregation exists in the domain. The shared schema is still exported so the
 * error screen states can be typed and the route contract stays explicit.
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'

/* ------------------------------------------------------------------------- */
/* Screen paths (single source of truth for server + client)                  */
/* ------------------------------------------------------------------------- */

export const JADWAL_TANDING_SCREEN_PATH = '/api/v2/screens/jadwal-tanding'
export const JADWAL_SENI_SCREEN_PATH = '/api/v2/screens/jadwal-seni'
/** The read-only pool page `/pertandingan/lihat-jadwal/pool/:nomor_pool`. */
export const SENI_JADWAL_SCREEN_PATH = '/api/v2/screens/seni-jadwal/pool/:nomor_pool'
/** The unfiltered `/seni/jadwal` variant (no pool param). */
export const SENI_JADWAL_ALL_SCREEN_PATH = '/api/v2/screens/seni-jadwal'
export const REKAP_JUARA_SCREEN_PATH = '/api/v2/screens/rekap-juara'
export const REKAP_MEDALI_SCREEN_PATH = '/api/v2/screens/rekap-medali'
export const REKAP_MEDALI_SENI_SCREEN_PATH = '/api/v2/screens/rekap-medali-seni'

/* ------------------------------------------------------------------------- */
/* Shared references                                                          */
/* ------------------------------------------------------------------------- */

/** The active tournament header both schedule screens need (`jumlah_*`). */
export const scheduleTournamentSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jumlah_gelanggang: z.number().int().nullable(),
  jumlah_pool: z.number().int().nullable(),
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
})

export type ScheduleTournament = z.infer<typeof scheduleTournamentSchema>

/** `{kelas | kontingen | pesilat}` reference — exactly what a cell prints. */
export const namedRefSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type NamedRef = z.infer<typeof namedRefSchema>

export const seniJenisSchema = z.enum(['TUNGGAL', 'GANDA', 'REGU'])

export type SeniJenis = z.infer<typeof seniJenisSchema>

/** `kategori_seni` row: the jadwal/seni tables print `nama` (the action uses `jenis`). */
export const kategoriSeniRefSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: seniJenisSchema,
})

export type KategoriSeniRef = z.infer<typeof kategoriSeniRefSchema>

/** `getPertandinganStatus` dictionary (`{name, value}`), never the raw column. */
export const pertandinganStatusSchema = z.strictObject({
  name: z.string(),
  value: z.string(),
})

export type PertandinganStatus = z.infer<typeof pertandinganStatusSchema>

/* ------------------------------------------------------------------------- */
/* `/pertandingan/jadwal/tanding`                                             */
/* ------------------------------------------------------------------------- */

/**
 * One corner of a match: the projected `PesilatSnapshot`, the `{isBye:true}`
 * sentinel, or `null` (an unresolved feeder). The screens print `BYE` for the
 * sentinel/null sides and `nama (kontingen)` for a real athlete.
 */
export const tandingPesertaSchema = z.union([
  z.strictObject({ isBye: z.literal(true) }),
  z.strictObject({
    id: z.number().int(),
    nama: z.string(),
    kontingen: namedRefSchema.nullable(),
  }),
  z.null(),
])

export type TandingPeserta = z.infer<typeof tandingPesertaSchema>

/** One `PertandinganListItem` projection: the exact round/venue table row. */
export const tandingMatchRowSchema = z.strictObject({
  id: z.number().int(),
  /** Realtime v2 state version (optimistic schedule edits). */
  version: z.number().int(),
  nomor_partai: z.string().nullable(),
  nomor_gelanggang: z.number().int().nullable(),
  kelas: namedRefSchema.nullable(),
  jenis: z.enum(['KUALIFIKASI', 'ELIMINASI']),
  status: pertandinganStatusSchema,
  pemenang: z.enum(['MERAH', 'BIRU', '-']).nullable(),
  alasan_kemenangan: z.string().nullable(),
  ronde: z.number().int(),
  merah: tandingPesertaSchema,
  biru: tandingPesertaSchema,
})

export type TandingMatchRow = z.infer<typeof tandingMatchRowSchema>

/** One round card (`<h4>Ronde n</h4>` + its `datatables-pertandingan`). */
export const jadwalTandingRondeSchema = z.strictObject({
  ronde: z.number().int(),
  pertandinganList: z.array(tandingMatchRowSchema),
})

export type JadwalTandingRonde = z.infer<typeof jadwalTandingRondeSchema>

/** `GET /api/v2/screens/jadwal-tanding` data payload. */
export const jadwalTandingScreenSchema = z.strictObject({
  tournament: scheduleTournamentSchema,
  kelasList: z.array(namedRefSchema),
  /** The selected `kelas` query value; `null` when the URL has none. */
  kelas: z.string().nullable(),
  rondePertandinganList: z.array(jadwalTandingRondeSchema),
  /** `{"1": rows, "2": rows, …}` for every venue of the active tournament. */
  gelanggangMap: z.record(z.string(), z.array(tandingMatchRowSchema)),
})

export type JadwalTandingScreen = z.infer<typeof jadwalTandingScreenSchema>

export const jadwalTandingResponseSchema = apiResponseSchema(jadwalTandingScreenSchema)

export type JadwalTandingResponse = z.infer<typeof jadwalTandingResponseSchema>

/* ------------------------------------------------------------------------- */
/* `/pertandingan/jadwal/seni`                                                */
/* ------------------------------------------------------------------------- */

/** `pesilat_seni` has a nullable `nama` (legacy rendered it verbatim). */
export const seniPesilatRefSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
})

export type SeniPesilatRef = z.infer<typeof seniPesilatRefSchema>

/** One `SeniScheduleRow` projection: the exact appearance/per-pool table row. */
export const seniMatchRowSchema = z.strictObject({
  id: z.number().int(),
  version: z.number().int(),
  nomor_pool: z.number().int().nullable(),
  nomor_penampil: z.string().nullable(),
  status: pertandinganStatusSchema,
  skor_akhir: z.number().nullable(),
  kategori: kategoriSeniRefSchema.nullable(),
  pesilat: seniPesilatRefSchema.nullable(),
  kontingen: namedRefSchema.nullable(),
})

export type SeniMatchRow = z.infer<typeof seniMatchRowSchema>

/** `GET /api/v2/screens/jadwal-seni` data payload. */
export const jadwalSeniScreenSchema = z.strictObject({
  tournament: scheduleTournamentSchema,
  kategoriList: z.array(kategoriSeniRefSchema),
  pertandinganList: z.array(seniMatchRowSchema),
  /** The selected `kategori` query value; `null` when the URL has none. */
  kategori: z.string().nullable(),
  /** `{"1": rows, "2": rows, …}` only when `jumlah_pool > 0` (legacy `{}`). */
  poolMap: z.record(z.string(), z.array(seniMatchRowSchema)),
})

export type JadwalSeniScreen = z.infer<typeof jadwalSeniScreenSchema>

export const jadwalSeniResponseSchema = apiResponseSchema(jadwalSeniScreenSchema)

export type JadwalSeniResponse = z.infer<typeof jadwalSeniResponseSchema>

/* ------------------------------------------------------------------------- */
/* `/pertandingan/lihat-jadwal/pool/:nomor_pool` (+ `/seni/jadwal`)            */
/* ------------------------------------------------------------------------- */

/**
 * One `seni.jadwal` row. The Edge view prints the already-stringified
 * `buildSeniPrintList` mapping (`kategori`, `pesilat`, `kontingen`,
 * `nomor_penampil`), so the DTO keeps exactly those four strings plus the id.
 */
export const seniJadwalRowSchema = z.strictObject({
  id: z.number().int(),
  kategori: z.string(),
  pesilat: z.string(),
  kontingen: z.string(),
  nomor_penampil: z.string().nullable(),
})

export type SeniJadwalRow = z.infer<typeof seniJadwalRowSchema>

/** `GET /api/v2/screens/seni-jadwal/pool/:nomor_pool` data payload. */
export const seniJadwalScreenSchema = z.strictObject({
  /** The `:nomor_pool` route param as a string; `null` for `/seni/jadwal`. */
  nomor_pool: z.string().nullable(),
  pertandinganList: z.array(seniJadwalRowSchema),
})

export type SeniJadwalScreen = z.infer<typeof seniJadwalScreenSchema>

export const seniJadwalResponseSchema = apiResponseSchema(seniJadwalScreenSchema)

export type SeniJadwalResponse = z.infer<typeof seniJadwalResponseSchema>

/* ------------------------------------------------------------------------- */
/* `/pertandingan/rekap-juara`                                                */
/* ------------------------------------------------------------------------- */

/** A winner cell: only the two printable strings (`-` when the entry is empty). */
export const juaraAthleteSchema = z.strictObject({
  nama: z.string(),
  kontingen: z.string().nullable(),
})

export type JuaraAthlete = z.infer<typeof juaraAthleteSchema>

/** One class block: `rowspan=4` kelas cell + the four juara rows. */
export const rekapJuaraRowSchema = z.strictObject({
  kelas: namedRefSchema,
  juara1: juaraAthleteSchema.nullable(),
  juara2: juaraAthleteSchema.nullable(),
  /** Always two slots; the view indexes `juara3[0]` and `juara3[1]`. */
  juara3: z.tuple([juaraAthleteSchema.nullable(), juaraAthleteSchema.nullable()]),
})

export type RekapJuaraRow = z.infer<typeof rekapJuaraRowSchema>

/** `GET /api/v2/screens/rekap-juara` data payload. */
export const rekapJuaraScreenSchema = z.strictObject({
  tournament: scheduleTournamentSchema,
  juaraList: z.array(rekapJuaraRowSchema),
})

export type RekapJuaraScreen = z.infer<typeof rekapJuaraScreenSchema>

export const rekapJuaraResponseSchema = apiResponseSchema(rekapJuaraScreenSchema)

export type RekapJuaraResponse = z.infer<typeof rekapJuaraResponseSchema>

/* ------------------------------------------------------------------------- */
/* `/pertandingan/rekap-medali`                                               */
/* ------------------------------------------------------------------------- */

/** Total column set (`E`/`P`/`PG`/`Total`). */
export const medalTotalSchema = z.strictObject({
  emas: z.number().int(),
  perak: z.number().int(),
  perunggu: z.number().int(),
  total: z.number().int(),
})

export type MedalTotal = z.infer<typeof medalTotalSchema>

/**
 * One class cell triple. `null` = no medal in that class: the Edge template
 * printed an empty string for the missing counter (plan §11 decision 3), which
 * is what the screen reproduces.
 */
export const medalPerKelasSchema = z.strictObject({
  emas: z.number().int().nullable(),
  perak: z.number().int().nullable(),
  perunggu: z.number().int().nullable(),
})

export type MedalPerKelas = z.infer<typeof medalPerKelasSchema>

export const rekapMedaliKelasSchema = z.strictObject({
  kelas_id: z.number().int(),
  nama: z.string(),
})

export type RekapMedaliKelas = z.infer<typeof rekapMedaliKelasSchema>

/** One kontingen row of the medal matrix. */
export const rekapMedaliRowSchema = z.strictObject({
  kontingen: namedRefSchema,
  jumlah: medalTotalSchema,
  jumlahPerKelas: z.record(z.string(), medalPerKelasSchema),
})

export type RekapMedaliRow = z.infer<typeof rekapMedaliRowSchema>

/** `GET /api/v2/screens/rekap-medali` data payload. */
export const rekapMedaliScreenSchema = z.strictObject({
  tournament: scheduleTournamentSchema,
  kelasList: z.array(rekapMedaliKelasSchema),
  kontingenList: z.array(namedRefSchema),
  rekapList: z.record(z.string(), rekapMedaliRowSchema),
})

export type RekapMedaliScreen = z.infer<typeof rekapMedaliScreenSchema>

export const rekapMedaliResponseSchema = apiResponseSchema(rekapMedaliScreenSchema)

export type RekapMedaliResponse = z.infer<typeof rekapMedaliResponseSchema>

/* ------------------------------------------------------------------------- */
/* Typed schedule API (`/api/schedules`)                                      */
/* ------------------------------------------------------------------------- */

export const SCHEDULE_API_PATH = '/api/schedules'

export const scheduleGenerateResponseSchema = apiResponseSchema(
  z.strictObject({
    generated: z.boolean(),
    /** `already-generated` keeps the legacy "do nothing" outcome observable. */
    reason: z.enum(['already-generated']).nullable(),
    matches: z.number().int().min(0),
  }),
)

export type ScheduleGenerateResponse = z.infer<typeof scheduleGenerateResponseSchema>

export const scheduleCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)

export type ScheduleCommandResponse = z.infer<typeof scheduleCommandResponseSchema>

export const tandingSettingsBodySchema = z.strictObject({
  jumlah_gelanggang: z.number().int().min(0, 'Jumlah gelanggang tidak valid.'),
})

export type TandingSettingsBody = z.infer<typeof tandingSettingsBodySchema>

export const tandingMatchBodySchema = z.strictObject({
  nomor_gelanggang: z.number().int().positive().nullable().optional(),
  nomor_partai: z.string().trim().max(32).nullable().optional(),
  /** Current version from the row; a mismatch is `409 CONFLICT`. */
  version: z.number().int().optional(),
})

export type TandingMatchBody = z.infer<typeof tandingMatchBodySchema>

export const seniSettingsBodySchema = z.strictObject({
  jumlah_pool: z.number().int().min(1, 'Jumlah pool minimal 1.'),
})

export type SeniSettingsBody = z.infer<typeof seniSettingsBodySchema>

export const seniMatchBodySchema = z.strictObject({
  nomor_pool: z.number().int().nullable().optional(),
  nomor_penampil: z.string().trim().max(32).nullable().optional(),
  version: z.number().int().optional(),
})

export type SeniMatchBody = z.infer<typeof seniMatchBodySchema>

/* ------------------------------------------------------------------------- */
/* Typed recap API (`/api/recaps`)                                            */
/* ------------------------------------------------------------------------- */

export const REKAP_API_PATH = '/api/recaps'
export const REKAP_JUARA_API_PATH = `${REKAP_API_PATH}/juara`
export const REKAP_MEDALI_API_PATH = `${REKAP_API_PATH}/medali`
export const REKAP_MEDALI_SENI_API_PATH = `${REKAP_API_PATH}/medali-seni`
