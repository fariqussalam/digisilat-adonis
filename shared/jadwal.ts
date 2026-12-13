import { z } from 'zod'
import { apiResponseSchema } from './http'

const scheduleTournamentSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jumlah_gelanggang: z.number().int().nullable(),
  jumlah_pool: z.number().int().nullable(),
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
})

export type ScheduleTournament = z.infer<typeof scheduleTournamentSchema>

const namedRefSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

const seniJenisSchema = z.enum(['TUNGGAL', 'GANDA', 'REGU'])

const kategoriSeniRefSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: seniJenisSchema,
})

const pertandinganStatusSchema = z.strictObject({
  name: z.string(),
  value: z.string(),
})

const tandingPesertaSchema = z.union([
  z.strictObject({ isBye: z.literal(true) }),
  z.strictObject({
    id: z.number().int(),
    nama: z.string(),
    kontingen: namedRefSchema.nullable(),
  }),
  z.null(),
])

export type TandingPeserta = z.infer<typeof tandingPesertaSchema>

const tandingMatchRowSchema = z.strictObject({
  id: z.number().int(),
  version: z.number().int(),
  nomor_partai: z.number().int().nullable(),
  nomor_gelanggang: z.number().int().nullable(),
  kelas: namedRefSchema.nullable(),
  jenis: z.enum(['KUALIFIKASI', 'ELIMINASI']),
  status: pertandinganStatusSchema,
  pemenang: z.enum(['MERAH', 'BIRU']).nullable(),
  alasan_kemenangan: z.string().nullable(),
  ronde: z.number().int(),
  merah: tandingPesertaSchema,
  biru: tandingPesertaSchema,
})

export type TandingMatchRow = z.infer<typeof tandingMatchRowSchema>

const jadwalTandingRondeSchema = z.strictObject({
  ronde: z.number().int(),
  pertandinganList: z.array(tandingMatchRowSchema),
})

export const jadwalTandingScreenSchema = z.strictObject({
  tournament: scheduleTournamentSchema,
  kelasList: z.array(namedRefSchema),
  kelas: z.string().nullable(),
  rondePertandinganList: z.array(jadwalTandingRondeSchema),
  gelanggangMap: z.record(z.string(), z.array(tandingMatchRowSchema)),
})

export type JadwalTandingScreen = z.infer<typeof jadwalTandingScreenSchema>

const seniPesilatRefSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
})

const seniMatchRowSchema = z.strictObject({
  id: z.number().int(),
  version: z.number().int(),
  nomor_pool: z.number().int().nullable(),
  nomor_penampil: z.number().int().nullable(),
  status: pertandinganStatusSchema,
  skor_akhir: z.number().nullable(),
  kategori: kategoriSeniRefSchema.nullable(),
  pesilat: seniPesilatRefSchema.nullable(),
  kontingen: namedRefSchema.nullable(),
})

export type SeniMatchRow = z.infer<typeof seniMatchRowSchema>

export const jadwalSeniScreenSchema = z.strictObject({
  tournament: scheduleTournamentSchema,
  kategoriList: z.array(kategoriSeniRefSchema),
  pertandinganList: z.array(seniMatchRowSchema),
  kategori: z.string().nullable(),
  poolMap: z.record(z.string(), z.array(seniMatchRowSchema)),
})

export type JadwalSeniScreen = z.infer<typeof jadwalSeniScreenSchema>

const seniJadwalRowSchema = z.strictObject({
  id: z.number().int(),
  kategori: z.string(),
  pesilat: z.string(),
  kontingen: z.string(),
  nomor_penampil: z.number().int().nullable(),
})

export type SeniJadwalRow = z.infer<typeof seniJadwalRowSchema>

export const seniJadwalScreenSchema = z.strictObject({
  nomor_pool: z.string().nullable(),
  pertandinganList: z.array(seniJadwalRowSchema),
})

export type SeniJadwalScreen = z.infer<typeof seniJadwalScreenSchema>

const juaraAthleteSchema = z.strictObject({
  nama: z.string(),
  kontingen: z.string().nullable(),
})

export type JuaraAthlete = z.infer<typeof juaraAthleteSchema>

const rekapJuaraRowSchema = z.strictObject({
  kelas: namedRefSchema,
  juara1: juaraAthleteSchema.nullable(),
  juara2: juaraAthleteSchema.nullable(),
  juara3: z.tuple([juaraAthleteSchema.nullable(), juaraAthleteSchema.nullable()]),
})

export type RekapJuaraRow = z.infer<typeof rekapJuaraRowSchema>

export const rekapJuaraScreenSchema = z.strictObject({
  tournament: scheduleTournamentSchema,
  juaraList: z.array(rekapJuaraRowSchema),
})

export type RekapJuaraScreen = z.infer<typeof rekapJuaraScreenSchema>

export const rekapJuaraResponseSchema = apiResponseSchema(rekapJuaraScreenSchema)

const medalTotalSchema = z.strictObject({
  emas: z.number().int(),
  perak: z.number().int(),
  perunggu: z.number().int(),
  total: z.number().int(),
})

const medalPerKelasSchema = z.strictObject({
  emas: z.number().int().nullable(),
  perak: z.number().int().nullable(),
  perunggu: z.number().int().nullable(),
})

const rekapMedaliKelasSchema = z.strictObject({
  kelas_id: z.number().int(),
  nama: z.string(),
})

export type RekapMedaliKelas = z.infer<typeof rekapMedaliKelasSchema>

const rekapMedaliRowSchema = z.strictObject({
  kontingen: namedRefSchema,
  jumlah: medalTotalSchema,
  jumlahPerKelas: z.record(z.string(), medalPerKelasSchema),
})

export type RekapMedaliRow = z.infer<typeof rekapMedaliRowSchema>

export const rekapMedaliScreenSchema = z.strictObject({
  pending: z.array(z.string()),
  tournament: scheduleTournamentSchema,
  kelasList: z.array(rekapMedaliKelasSchema),
  kontingenList: z.array(namedRefSchema),
  rekapList: z.record(z.string(), rekapMedaliRowSchema),
})

export type RekapMedaliScreen = z.infer<typeof rekapMedaliScreenSchema>

export const rekapMedaliResponseSchema = apiResponseSchema(rekapMedaliScreenSchema)

export const scheduleGenerateResponseSchema = apiResponseSchema(
  z.strictObject({
    generated: z.boolean(),
    reason: z.enum(['already-generated']).nullable(),
    matches: z.number().int().min(0),
  }),
)

export const scheduleCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)

export const tandingSettingsBodySchema = z.strictObject({
  jumlah_gelanggang: z.number().int().min(0, 'Jumlah gelanggang tidak valid.'),
})

export type TandingSettingsBody = z.infer<typeof tandingSettingsBodySchema>

export const tandingMatchBodySchema = z.strictObject({
  nomor_gelanggang: z.number().int().positive().nullable().optional(),
  nomor_partai: z.number().int().min(1).nullable().optional(),
  version: z.number().int().optional(),
})

export type TandingMatchBody = z.infer<typeof tandingMatchBodySchema>

export const seniSettingsBodySchema = z.strictObject({
  jumlah_pool: z.number().int().min(1, 'Jumlah pool minimal 1.'),
})

export type SeniSettingsBody = z.infer<typeof seniSettingsBodySchema>

export const seniMatchBodySchema = z.strictObject({
  nomor_pool: z.number().int().nullable().optional(),
  nomor_penampil: z.number().int().min(1).nullable().optional(),
  version: z.number().int().optional(),
})

export type SeniMatchBody = z.infer<typeof seniMatchBodySchema>
