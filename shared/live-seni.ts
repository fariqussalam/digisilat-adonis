/**
 * Seni live-screen contracts shared by the `/api/turnamen/:tid/live/seni/*` loaders and
 * the React screens.
 *
 * Two shapes live here on purpose:
 *
 * - the **loader DTOs** (pool list, page meta, print list) are strict
 *   projections of the frozen legacy locals: the React screens render the exact
 *   field names the Edge templates dereferenced (`pertandingan.kategori.nama`,
 *   `pertandingan.pesilat.nama`, `pertandingan.kontingen.nama`,
 *   `pertandingan.nomor_penampil`), not normalised DB rows;
 * - the **socket payload** (`data-pertandingan-seni`) is the frozen wire
 *   document from `src/realtime/contract.ts`. It is validated permissively
 *   (`loose` nested objects) because the legacy document embeds whole relation
 *   snapshots; the screens only read the documented keys.
 *
 * This module must stay browser-safe: zod + `shared/http` only, never a server
 * import (`src/realtime/contract.ts` is a Bun module).
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'

/* ------------------------------------------------------------------------- */
/* Paths                                                                      */
/* ------------------------------------------------------------------------- */

/** `GET /api/turnamen/:tid/live/seni/pools/:nomor` — admin pool page. */
export function seniPoolScreenUrl(tournamentId: number | string, nomorPool: string | number): string {
  return `/api/turnamen/${tournamentId}/live/seni/pools/${encodeURIComponent(String(nomorPool))}`
}

/** `GET /api/turnamen/:tid/live/seni/pools/:nomor/:halaman` — role page (dewan/display/juri/timer). */
export function seniHalamanScreenUrl(
  tournamentId: number | string,
  nomorPool: string | number,
  halaman: string,
): string {
  return `${seniPoolScreenUrl(tournamentId, nomorPool)}/${halaman}`
}

/* ------------------------------------------------------------------------- */
/* Enums                                                                      */
/* ------------------------------------------------------------------------- */

export const seniTipeSchema = z.enum(['tunggal', 'ganda', 'regu'])

export type SeniTipe = z.infer<typeof seniTipeSchema>

export const seniHalamanRoleSchema = z.enum(['dewan', 'display', 'juri', 'timer'])

export type SeniHalamanRole = z.infer<typeof seniHalamanRoleSchema>

/* ------------------------------------------------------------------------- */
/* Legacy row projections                                                     */
/* ------------------------------------------------------------------------- */

/** Tournament header, the five fields the live templates print. */
export const seniTournamentHeaderSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
})

export type SeniTournamentHeader = z.infer<typeof seniTournamentHeaderSchema>

/** One relation snapshot as the frozen templates print it. */
export const seniRelationSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
})

export type SeniRelation = z.infer<typeof seniRelationSchema>

/** Kategori snapshot (`kategori_seni.nama` / `.jenis`). */
export const seniKategoriSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: z.string().nullable(),
})

export type SeniKategori = z.infer<typeof seniKategoriSchema>

/** Status dictionary (`{name, value}`, e.g. `{BERJALAN,"Sedang Berjalan"}`). */
export const seniStatusSchema = z.strictObject({
  name: z.string(),
  value: z.string(),
})

export type SeniStatus = z.infer<typeof seniStatusSchema>

/**
 * One `pertandingan_seni` row as `seni/admin.edge` and the page headers render
 * it. `skor_akhir` is the published scalar (nullable) and stays raw.
 */
export const seniScheduleRowSchema = z.strictObject({
  id: z.number().int(),
  nomor_pool: z.number().int().nullable(),
  nomor_penampil: z.string().nullable(),
  tanggal_pertandingan: z.string().nullable(),
  skor_akhir: z.number().int().nullable(),
  kategori: seniKategoriSchema.nullable(),
  pesilat: seniRelationSchema.nullable(),
  kontingen: seniRelationSchema.nullable(),
  status: seniStatusSchema,
})

export type SeniScheduleRow = z.infer<typeof seniScheduleRowSchema>

/** One halaman link row (legacy `SENI_HALAMAN_LIST`). */
export const seniHalamanLinkSchema = z.strictObject({
  name: z.string(),
  label: z.string(),
})

export type SeniHalamanLink = z.infer<typeof seniHalamanLinkSchema>

/* ------------------------------------------------------------------------- */
/* Loader DTOs                                                                */
/* ------------------------------------------------------------------------- */

/** `GET /api/turnamen/:tid/live/seni/pools/:nomor` */
export const seniPoolScreenSchema = z.strictObject({
  role: z.literal('admin'),
  nomor_pool: z.string(),
  tournament: seniTournamentHeaderSchema.nullable(),
  halaman: z.array(seniHalamanLinkSchema),
  pertandinganList: z.array(seniScheduleRowSchema),
  pertandinganAktif: seniScheduleRowSchema.nullable(),
  currentUrl: z.string(),
})

export type SeniPoolScreen = z.infer<typeof seniPoolScreenSchema>

export const seniPoolScreenResponseSchema = apiResponseSchema(seniPoolScreenSchema)

export type SeniPoolScreenResponse = z.infer<typeof seniPoolScreenResponseSchema>

/** `GET /api/turnamen/:tid/live/seni/pools/:nomor/:halaman` */
export const seniHalamanScreenSchema = z.strictObject({
  role: seniHalamanRoleSchema,
  nomor_pool: z.string(),
  tipe: seniTipeSchema,
  pertandingan: seniScheduleRowSchema,
  tournament: seniTournamentHeaderSchema.nullable(),
  forPrinted: z.boolean(),
  /** The frozen `data-pertandingan-seni` document (lazy: defined below). */
  initialPayload: z.lazy(() => seniLivePayloadSchema).nullable(),
  currentUrl: z.string(),
})

export type SeniHalamanScreen = z.infer<typeof seniHalamanScreenSchema>

export const seniHalamanScreenResponseSchema = apiResponseSchema(seniHalamanScreenSchema)

export type SeniHalamanScreenResponse = z.infer<typeof seniHalamanScreenResponseSchema>

/* ------------------------------------------------------------------------- */
/* Socket payload (`data-pertandingan-seni`)                                  */
/* ------------------------------------------------------------------------- */

const nomorJurusSchema = z.union([z.number(), z.string()])

export const seniJurusNilaiSchema = z.strictObject({
  nomorJurus: nomorJurusSchema,
  jumlahNilai: z.number(),
})

export type SeniJurusNilai = z.infer<typeof seniJurusNilaiSchema>

export const seniPenguranganSchema = z.strictObject({
  nomorJurus: nomorJurusSchema,
  nilai: z.number(),
})

export type SeniPengurangan = z.infer<typeof seniPenguranganSchema>

export const seniHukumanEntrySchema = z.strictObject({
  kategori: z.string(),
  nilai: z.number(),
})

export type SeniHukumanEntry = z.infer<typeof seniHukumanEntrySchema>

/** Tunggal/regu juror tree (`JuriSeni` in the realtime contract). */
export const seniJuriTunggalReguSchema = z.looseObject({
  nama: z.string(),
  nomorJuri: z.number(),
  daftarNilai: z.array(seniJurusNilaiSchema),
  pengurangan: z.array(seniPenguranganSchema),
  hukuman: z.array(seniHukumanEntrySchema),
  kemantapan: z.number(),
  diskualifikasi: z.boolean().optional(),
})

export type SeniJuriTunggalRegu = z.infer<typeof seniJuriTunggalReguSchema>

/** Ganda juror tree (`JuriGanda` in the realtime contract). */
export const seniJuriGandaSchema = z.looseObject({
  nama: z.string(),
  nomorJuri: z.number(),
  nilaiHukuman: z.record(z.string(), z.number()),
  nilaiSerangBela: z.number(),
  nilaiKemantapan: z.number(),
  nilaiPenghayatan: z.number(),
  diskualifikasi: z.boolean().optional(),
})

export type SeniJuriGanda = z.infer<typeof seniJuriGandaSchema>

export const seniJuriSchema = z.union([seniJuriTunggalReguSchema, seniJuriGandaSchema])

export type SeniJuri = z.infer<typeof seniJuriSchema>

/** Published result subtree; the juror keys are full copies (legacy). */
export const seniSkorAkhirSchema = z.looseObject({
  juriTeratas: seniJuriSchema,
  juriTerendah: seniJuriSchema,
  totalNilai: z.number(),
  nilaiTeratas: z.number(),
  nilaiTerendah: z.number(),
})

export type SeniSkorAkhir = z.infer<typeof seniSkorAkhirSchema>

/**
 * Payload-embedded snapshots are the *full* legacy rows (`created_at`,
 * `tournament_id`, `kategori_seni`, …), so the live document parses them
 * permissively while the loader DTOs above stay strict projections.
 */
const seniRelationSnapshotSchema = z.looseObject({
  id: z.number(),
  nama: z.string().nullable(),
})

const seniKategoriSnapshotSchema = z.looseObject({
  id: z.number(),
  nama: z.string(),
  jenis: z.string().nullable(),
})

/**
 * `data-pertandingan-seni` — the live document the screens consume.
 *
 * `dewanJuri`, `skor_akhir` and `tanggal_pertandingan` are optional because an
 * uninitialised legacy match emits only the five re-attached keys.
 */
export const seniLivePayloadSchema = z.looseObject({
  id: z.number().optional(),
  nomor_pool: z.number().nullable(),
  nomor_penampil: z.string().nullable(),
  kategori: seniKategoriSnapshotSchema.nullable(),
  pesilat: z
    .looseObject({
      id: z.number(),
      nama: z.string().nullable(),
      kontingen: seniRelationSnapshotSchema.nullable().optional(),
    })
    .nullable(),
  tanggal_pertandingan: z.string().nullable().optional(),
  skor_akhir: seniSkorAkhirSchema.nullable().optional(),
  diskualifikasi: z.union([z.number(), z.boolean()]).optional(),
  dewanJuri: z.record(z.string(), seniJuriSchema).optional(),
})

export type SeniLivePayload = z.infer<typeof seniLivePayloadSchema>

/* ------------------------------------------------------------------------- */
/* Client -> server event payloads (documented wire contract)                 */
/* ------------------------------------------------------------------------- */

/** Every seni-specific event the screens may emit (names only; no server import). */
export type SeniClientEvent =
  | 'get-data-pertandingan-seni'
  | 'input-skor-pengurangan'
  | 'input-skor-kemantapan'
  | 'input-skor-hukuman'
  | 'hapus-skor-hukuman'
  | 'set-diskualifikasi'
  | 'seni-pengumuman-skor'
  | 'input-skor-ganda'
  | 'input-skor-hukuman-ganda'
  | 'hapus-skor-hukuman-ganda'
  | 'timer-command'
  | 'refresh-pertandingan'

export type SeniServerEvent = 'data-pertandingan-seni' | 'timer-command' | 'refresh'

export interface SeniTimerCommand {
  command: 'start' | 'stop' | 'reset' | 'set' | (string & {})
  countdown?: number
}

/** Type guard for the two juror tree shapes. */
export function isTunggalReguJuri(juri: SeniJuri): juri is SeniJuriTunggalRegu {
  return Array.isArray((juri as SeniJuriTunggalRegu).daftarNilai)
}

/** Type guard for the ganda juror tree. */
export function isGandaJuri(juri: SeniJuri): juri is SeniJuriGanda {
  const penalties = (juri as SeniJuriGanda).nilaiHukuman
  return typeof penalties === 'object' && penalties !== null
}
