/**
 * Live-screen contracts shared by the `/api/v2` loaders (Bun) and the React
 * arena screens (browser).
 *
 * Two independent contracts live here on purpose:
 *
 * 1. **Loader DTOs** (`tandingGelanggangScreenSchema`, `tandingHalamanScreenSchema`)
 *    — zod schemas for the `/api/v2/screens/tanding/...` responses, validated on
 *    both sides of the seam.
 * 2. **Socket wire types** — a faithful *copy* of the frozen realtime contract
 *    (`src/realtime/contract.ts`) for the tanding screen. The browser must not
 *    import `src/realtime/contract.ts` (it pulls in `socket.io` server types), so
 *    the event names, rooms and payload shapes are duplicated here verbatim.
 *
 * Nothing in this module may import the database, the server or socket.io.
 */
import { z } from 'zod'
import { apiResponseSchema } from './http'

/* ------------------------------------------------------------------------- */
/* URL contract                                                               */
/* ------------------------------------------------------------------------- */

/**
 * `/api/v2` screen loaders owned by the tanding live workstream. `:nomor` is the
 * `nomor_gelanggang` URL segment; `:halaman` is whitelisted to the four role
 * screens (`dewan|display|juri|timer`), mirroring `TandingController.halaman`.
 */
export const TANDING_GELANGGANG_SCREEN_PATH = '/api/v2/screens/tanding/gelanggang/:nomor'
export const TANDING_HALAMAN_SCREEN_PATH = '/api/v2/screens/tanding/halaman/:nomor/:halaman'

/** Browser URL of the admin (gelanggang) screen loader. */
export function tandingGelanggangScreenUrl(nomorGelanggang: string | number): string {
  return `/api/v2/screens/tanding/gelanggang/${encodeURIComponent(String(nomorGelanggang))}`
}

/** Browser URL of a role-screen loader. */
export function tandingHalamanScreenUrl(
  nomorGelanggang: string | number,
  halaman: TandingHalamanName,
): string {
  return `/api/v2/screens/tanding/halaman/${encodeURIComponent(String(nomorGelanggang))}/${halaman}`
}

/* ------------------------------------------------------------------------- */
/* Screen vocabulary                                                          */
/* ------------------------------------------------------------------------- */

/** The four role screens under `/tanding/gelanggang/:nomor/:halaman`. */
export const tandingHalamanNameSchema = z.enum(['dewan', 'display', 'juri', 'timer'])
export type TandingHalamanName = z.infer<typeof tandingHalamanNameSchema>

export const TANDING_HALAMAN_NAMES: readonly TandingHalamanName[] = tandingHalamanNameSchema.options

/**
 * The `window.sudut` / `window.alasanKemenangan` globals of
 * `layouts/pertandingan.edge:42-53`, moved into constants (spec §1.6). The
 * values are the exact `option` labels the announcement modal submits.
 */
export const TANDING_SUDUT_LIST = ['Merah', 'Biru'] as const

export const TANDING_ALASAN_KEMENANGAN_LIST = [
  'Menang Angka',
  'Menang Teknik',
  'Menang Mutlak',
  'Menang W.M.P',
  'Menang Undur Diri',
  'Menang Diskualifikasi',
] as const

export type TandingSudutLabel = (typeof TANDING_SUDUT_LIST)[number]
export type TandingAlasanKemenangan = (typeof TANDING_ALASAN_KEMENANGAN_LIST)[number]

/* ------------------------------------------------------------------------- */
/* Legacy row snapshots embedded in the payloads                              */
/* ------------------------------------------------------------------------- */

const timestampSchema = z.string().nullable()

/** `Kelas.toJSON()` snapshot (also the `kelas` cell of a schedule row). */
export const kelasSnapshotSchema = z.strictObject({
  id: z.number().int(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  nama: z.string(),
  tournament_id: z.number().int().nullable(),
})
export type KelasSnapshot = z.infer<typeof kelasSnapshotSchema>

/** `Kontingen.toJSON()` snapshot embedded in a peserta row. */
export const kontingenSnapshotSchema = z.strictObject({
  id: z.number().int(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  nama: z.string(),
  tournament_id: z.number().int().nullable(),
})
export type KontingenSnapshot = z.infer<typeof kontingenSnapshotSchema>

/** `PesilatService.getPesilatTanding` snapshot (`merah`/`biru`). */
export const pesilatSnapshotSchema = z.strictObject({
  id: z.number().int(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  nama: z.string(),
  kontingen_id: z.number().int().nullable(),
  kelas_id: z.number().int(),
  tournament_id: z.number().int(),
  kelas: kelasSnapshotSchema.nullable(),
  kontingen: kontingenSnapshotSchema.nullable(),
})
export type PesilatSnapshot = z.infer<typeof pesilatSnapshotSchema>

/** Bracket-bye sentinel (`{ isBye: true }`) — never dereference `.nama`. */
export const perMatchPesertaSchema = z
  .union([pesilatSnapshotSchema, z.strictObject({ isBye: z.literal(true) })])
  .nullable()
export type PerMatchPeserta = z.infer<typeof perMatchPesertaSchema>

/** One schedule row (`PertandinganService.prosesPertandingan`). */
export const tandingScheduleRowSchema = z.strictObject({
  id: z.number().int(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  tanggal_pertandingan: z.string().nullable(),
  skor_merah: z.number().int().nullable(),
  skor_biru: z.number().int().nullable(),
  pemenang: z.enum(['MERAH', 'BIRU', '-']).nullable(),
  alasan_kemenangan: z.string().nullable(),
  status: z.strictObject({ name: z.string(), value: z.string() }),
  tournament_id: z.number().int(),
  kelas_id: z.number().int(),
  ronde: z.number().int(),
  /** The composer always overwrites the stale cached blob with `null`. */
  data_pertandingan: z.null(),
  jenis: z.string(),
  nomor_gelanggang: z.number().int().nullable(),
  nomor_partai: z.string().nullable(),
  merah: perMatchPesertaSchema,
  biru: perMatchPesertaSchema,
  kelas: kelasSnapshotSchema.nullable(),
})
export type TandingScheduleRow = z.infer<typeof tandingScheduleRowSchema>

/** Tournament header cells the five screens render. */
export const liveTournamentHeaderSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
})
export type LiveTournamentHeader = z.infer<typeof liveTournamentHeaderSchema>

/** One row of the "Halaman" table on the admin page. */
export const tandingHalamanLinkSchema = z.strictObject({
  name: z.string(),
  label: z.string(),
  slug: tandingHalamanNameSchema,
})
export type TandingHalamanLink = z.infer<typeof tandingHalamanLinkSchema>

/* ------------------------------------------------------------------------- */
/* Socket wire shapes (frozen contract — copied verbatim, do not reshape)     */
/* ------------------------------------------------------------------------- */

/** Match ids are numeric in the DB, but the wire carries `number | string`. */
export type PertandinganId = number | string

/** Lowercase corner values on the wire. */
export type Sudut = 'merah' | 'biru'
export type Indikator = '+' | '-'

/** One `DigiSilat.Nilai` entry as sent by the juri keypad. */
export interface NilaiWire {
  sudut: Sudut
  ronde: number
  indikator?: Indikator
  nilai: number
  /** Legacy union: bare number for plain points, `"1+1"`-style combo string. */
  nilaiString?: number | string
}

/** One judge slice of `data-pertandingan.dewanJuri`. */
export interface DewanJuriWireEntry {
  nama: string
  nomorJuri: number
  penilaian: NilaiWire[]
}

/** `hasil_seri` entry the display paints after a Menang Angka announcement. */
export interface HasilSeriWireEntry {
  nomor_juri: number | string
  pemenang?: 'merah' | 'biru' | string
}

/** Exact `data-pertandingan` S→C payload (`contract.ts:221-235`). */
export interface TandingPayloadWire {
  id: number
  ronde: number
  merah: PesilatSnapshot | { isBye: true } | null
  biru: PesilatSnapshot | { isBye: true } | null
  kelas: KelasSnapshot | null
  nomor_partai: string | null
  dewanJuri: Record<string, DewanJuriWireEntry>
  /** Legacy sentinel `'-'` when no winner yet (truthy — do not test truthiness). */
  pemenang?: 'MERAH' | 'BIRU' | '-'
  alasan_kemenangan?: string
  /** Omitted when falsy (0) — a legacy quirk the payload preserves. */
  skor_merah?: number
  skor_biru?: number
  updated_at?: string
  /** Parsed JSON from the DB when present (array of hasil_seri entries). */
  hasil_seri?: unknown
}

/** `timer-command` payload shape; tanding `stop` carries **no** countdown. */
export interface TimerCommandWire {
  command: 'start' | 'stop' | 'reset' | 'set'
  countdown?: number
}

/** `refresh-pertandingan` payload: a bare match id, not an object. */
export type RefreshPertandinganWire = PertandinganId

/**
 * Zod twin of {@link TandingPayloadWire}, used to validate the loader's
 * `initialPayload` (the socket payloads themselves are trusted server output).
 * `nilaiString` keeps its number|string union and is optional (the socket
 * `input-skor` capture omits it).
 */
export const nilaiWireSchema = z.strictObject({
  sudut: z.enum(['merah', 'biru']),
  ronde: z.number().int(),
  indikator: z.enum(['+', '-']).optional(),
  nilai: z.number(),
  nilaiString: z.union([z.number(), z.string()]).optional(),
})

export const dewanJuriWireEntrySchema = z.strictObject({
  nama: z.string(),
  nomorJuri: z.number().int(),
  penilaian: z.array(nilaiWireSchema),
})

export const tandingPayloadSchema = z.strictObject({
  id: z.number().int(),
  ronde: z.number().int(),
  merah: perMatchPesertaSchema,
  biru: perMatchPesertaSchema,
  kelas: kelasSnapshotSchema.nullable(),
  nomor_partai: z.string().nullable(),
  dewanJuri: z.record(z.string(), dewanJuriWireEntrySchema),
  pemenang: z.enum(['MERAH', 'BIRU', '-']).optional(),
  alasan_kemenangan: z.string().optional(),
  skor_merah: z.number().int().optional(),
  skor_biru: z.number().int().optional(),
  updated_at: z.string().optional(),
  hasil_seri: z.unknown().optional(),
})

/** Any handshake `type` (room prefix) the server knows. */
export type PertandinganType = 'tanding' | 'tunggal' | 'ganda' | 'regu' | 'seni'

/** Events the tanding screens listen to (S→C). */
export interface TandingServerEvents {
  'data-pertandingan': (payload: TandingPayloadWire) => void
  'kontrol-ronde': (ronde: number) => void
  'timer-command': (command: TimerCommandWire) => void
  /** Global event: legacy does `window.location.reload()`. */
  refresh: () => void
}

/** Events the tanding screens emit (C→S). */
export interface TandingClientEvents {
  'get-data-pertandingan': (payload: { pertandinganId: PertandinganId }) => void
  'input-skor': (payload: {
    pertandinganId: PertandinganId
    nomorJuri: number | string
    nilai: NilaiWire
  }) => void
  'hapus-skor': (payload: {
    pertandinganId: PertandinganId
    nomorJuri: number | string
    ronde: number
    sudut: Sudut
  }) => void
  'kontrol-ronde': (payload: { pertandinganId: PertandinganId; ronde: number }) => void
  'timer-command': (payload: TimerCommandWire) => void
  'refresh-pertandingan': (pertandinganId: RefreshPertandinganWire) => void
}

/* ------------------------------------------------------------------------- */
/* `/api/v2` screen payloads                                                  */
/* ------------------------------------------------------------------------- */

/** `/api/v2/screens/tanding/gelanggang/:nomor` — the operator page. */
export const tandingGelanggangScreenSchema = z.strictObject({
  role: z.literal('admin'),
  nomor_gelanggang: z.string(),
  tournament: liveTournamentHeaderSchema,
  halaman: z.array(tandingHalamanLinkSchema),
  pertandinganList: z.array(tandingScheduleRowSchema),
  pertandinganAktif: tandingScheduleRowSchema.nullable(),
  currentUrl: z.string(),
})
export type TandingGelanggangScreen = z.infer<typeof tandingGelanggangScreenSchema>

/** Query values are strings; repeated keys collapse to their first value. */
export const requestParamsSchema = z.record(z.string(), z.string())

export type RequestParams = z.infer<typeof requestParamsSchema>

/**
 * `/api/v2/screens/tanding/halaman/:nomor/:halaman` — one role screen.
 *
 * `initialPayload` is the fresh `data-pertandingan` document so the first paint
 * is not empty (spec §2.2). Live changes arrive only over the socket.
 */
export const tandingHalamanScreenSchema = z.strictObject({
  role: tandingHalamanNameSchema,
  nomor_gelanggang: z.string(),
  tournament: liveTournamentHeaderSchema,
  pertandingan: tandingScheduleRowSchema,
  request_params: requestParamsSchema,
  forPrinted: z.boolean(),
  initialPayload: tandingPayloadSchema.nullable(),
  currentUrl: z.string(),
})
export type TandingHalamanScreen = z.infer<typeof tandingHalamanScreenSchema>

/** Success envelopes for `fetchScreen`. */
export const tandingGelanggangScreenResponseSchema = apiResponseSchema(tandingGelanggangScreenSchema)
export const tandingHalamanScreenResponseSchema = apiResponseSchema(tandingHalamanScreenSchema)

export type TandingGelanggangScreenResponse = z.infer<typeof tandingGelanggangScreenResponseSchema>
export type TandingHalamanScreenResponse = z.infer<typeof tandingHalamanScreenResponseSchema>
