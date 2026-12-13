import { z } from 'zod'

export const tandingHalamanNameSchema = z.enum(['dewan', 'display', 'juri', 'timer'])
export type TandingHalamanName = z.infer<typeof tandingHalamanNameSchema>

export const TANDING_HALAMAN_NAMES: readonly TandingHalamanName[] = tandingHalamanNameSchema.options

export const TANDING_SUDUT_LIST = ['Merah', 'Biru'] as const

export const TANDING_ALASAN_KEMENANGAN_LIST = [
  'Menang Angka',
  'Menang Teknik',
  'Menang Mutlak',
  'Menang W.M.P',
  'Menang Undur Diri',
  'Menang Diskualifikasi',
] as const

export const ALASAN_KEMENANGAN_LABEL = {
  MENANG_ANGKA: 'Menang Angka',
  MENANG_TEKNIK: 'Menang Teknik',
  MENANG_MUTLAK: 'Menang Mutlak',
  MENANG_WMP: 'Menang W.M.P',
  MENANG_UNDUR_DIRI: 'Menang Undur Diri',
  MENANG_DISKUALIFIKASI: 'Menang Diskualifikasi',
  MENANG_BYE: 'Menang BYE',
  LAINNYA: 'Lainnya',
} as const

const timestampSchema = z.string().nullable()

const kelasSnapshotSchema = z.strictObject({
  id: z.number().int(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  nama: z.string(),
  tournament_id: z.number().int().nullable(),
})
export type KelasSnapshot = z.infer<typeof kelasSnapshotSchema>

const kontingenSnapshotSchema = z.strictObject({
  id: z.number().int(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  nama: z.string(),
  tournament_id: z.number().int().nullable(),
})
export type KontingenSnapshot = z.infer<typeof kontingenSnapshotSchema>

const pesilatSnapshotSchema = z.strictObject({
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

const perMatchPesertaSchema = z
  .union([pesilatSnapshotSchema, z.strictObject({ isBye: z.literal(true) })])
  .nullable()
export type PerMatchPeserta = z.infer<typeof perMatchPesertaSchema>

const tandingScheduleRowSchema = z.strictObject({
  id: z.number().int(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
  tanggal_pertandingan: z.string().nullable(),
  skor_merah: z.number().int().nullable(),
  skor_biru: z.number().int().nullable(),
  pemenang: z.enum(['MERAH', 'BIRU']).nullable(),
  alasan_kemenangan: z.string().nullable(),
  status: z.strictObject({ name: z.string(), value: z.string() }),
  tournament_id: z.number().int(),
  kelas_id: z.number().int(),
  ronde: z.number().int(),
  jenis: z.string(),
  nomor_gelanggang: z.number().int().nullable(),
  nomor_partai: z.number().int().nullable(),
  merah: perMatchPesertaSchema,
  biru: perMatchPesertaSchema,
  kelas: kelasSnapshotSchema.nullable(),
})
export type TandingScheduleRow = z.infer<typeof tandingScheduleRowSchema>

const liveTournamentHeaderSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
})
export type LiveTournamentHeader = z.infer<typeof liveTournamentHeaderSchema>

const tandingHalamanLinkSchema = z.strictObject({
  name: z.string(),
  label: z.string(),
  slug: tandingHalamanNameSchema,
})

export type PertandinganId = number | string

export type Sudut = 'merah' | 'biru'

export interface NilaiWire {
  sudut: Sudut
  ronde: number
  indikator?: '+' | '-'
  nilai: number
  nilaiString?: number | string
}

export interface DewanJuriWireEntry {
  nama: string
  nomorJuri: number
  penilaian: NilaiWire[]
}

export interface HasilSeriWireEntry {
  nomor_juri: number | string
  pemenang?: 'merah' | 'biru' | string
}

export interface TandingPayloadWire {
  id: number
  ronde: number
  merah: PesilatSnapshot | { isBye: true } | null
  biru: PesilatSnapshot | { isBye: true } | null
  kelas: KelasSnapshot | null
  nomor_partai: number | null
  dewanJuri: Record<string, DewanJuriWireEntry>
  pemenang?: 'MERAH' | 'BIRU' | '-'
  alasan_kemenangan?: string
  skor_merah?: number
  skor_biru?: number
  updated_at?: string
  hasil_seri?: unknown
}

const nilaiWireSchema = z.strictObject({
  sudut: z.enum(['merah', 'biru']),
  ronde: z.number().int(),
  indikator: z.enum(['+', '-']).optional(),
  nilai: z.number(),
  nilaiString: z.union([z.number(), z.string()]).optional(),
})

const dewanJuriWireEntrySchema = z.strictObject({
  nama: z.string(),
  nomorJuri: z.number().int(),
  penilaian: z.array(nilaiWireSchema),
})

const tandingPayloadSchema = z.strictObject({
  id: z.number().int(),
  ronde: z.number().int(),
  merah: perMatchPesertaSchema,
  biru: perMatchPesertaSchema,
  kelas: kelasSnapshotSchema.nullable(),
  nomor_partai: z.number().int().nullable(),
  dewanJuri: z.record(z.string(), dewanJuriWireEntrySchema),
  pemenang: z.enum(['MERAH', 'BIRU', '-']).optional(),
  alasan_kemenangan: z.string().optional(),
  skor_merah: z.number().int().optional(),
  skor_biru: z.number().int().optional(),
  updated_at: z.string().optional(),
  hasil_seri: z.unknown().optional(),
})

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

const requestParamsSchema = z.record(z.string(), z.string())

export type RequestParams = z.infer<typeof requestParamsSchema>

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
