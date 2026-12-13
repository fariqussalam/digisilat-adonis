import { z } from 'zod'

const seniTipeSchema = z.enum(['tunggal', 'ganda', 'regu'])

export type SeniTipe = z.infer<typeof seniTipeSchema>

const seniHalamanRoleSchema = z.enum(['dewan', 'display', 'juri', 'timer'])

export type SeniHalamanRole = z.infer<typeof seniHalamanRoleSchema>

const seniTournamentHeaderSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
})

export type SeniTournamentHeader = z.infer<typeof seniTournamentHeaderSchema>

const seniRelationSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
})

const seniKategoriSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: z.string().nullable(),
})

const seniStatusSchema = z.strictObject({
  name: z.string(),
  value: z.string(),
})

const seniScheduleRowSchema = z.strictObject({
  id: z.number().int(),
  nomor_pool: z.number().int().nullable(),
  nomor_penampil: z.number().int().nullable(),
  tanggal_pertandingan: z.string().nullable(),
  skor_akhir: z.number().int().nullable(),
  kategori: seniKategoriSchema.nullable(),
  pesilat: seniRelationSchema.nullable(),
  kontingen: seniRelationSchema.nullable(),
  status: seniStatusSchema,
})

export type SeniScheduleRow = z.infer<typeof seniScheduleRowSchema>

const seniHalamanLinkSchema = z.strictObject({
  name: z.string(),
  label: z.string(),
})

export type SeniHalamanLink = z.infer<typeof seniHalamanLinkSchema>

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

export const seniHalamanScreenSchema = z.strictObject({
  role: seniHalamanRoleSchema,
  nomor_pool: z.string(),
  tipe: seniTipeSchema,
  pertandingan: seniScheduleRowSchema,
  tournament: seniTournamentHeaderSchema.nullable(),
  forPrinted: z.boolean(),
  initialPayload: z.lazy(() => seniLivePayloadSchema).nullable(),
  currentUrl: z.string(),
})

export type SeniHalamanScreen = z.infer<typeof seniHalamanScreenSchema>

const nomorJurusSchema = z.union([z.number(), z.string()])

const seniJurusNilaiSchema = z.strictObject({
  nomorJurus: nomorJurusSchema,
  jumlahNilai: z.number(),
})

const seniPenguranganSchema = z.strictObject({
  nomorJurus: nomorJurusSchema,
  nilai: z.number(),
})

const seniHukumanEntrySchema = z.strictObject({
  kategori: z.string(),
  nilai: z.number(),
})

const seniJuriTunggalReguSchema = z.looseObject({
  nama: z.string(),
  nomorJuri: z.number(),
  daftarNilai: z.array(seniJurusNilaiSchema),
  pengurangan: z.array(seniPenguranganSchema),
  hukuman: z.array(seniHukumanEntrySchema),
  kemantapan: z.number(),
  diskualifikasi: z.boolean().optional(),
})

export type SeniJuriTunggalRegu = z.infer<typeof seniJuriTunggalReguSchema>

const seniJuriGandaSchema = z.looseObject({
  nama: z.string(),
  nomorJuri: z.number(),
  nilaiHukuman: z.record(z.string(), z.number()),
  nilaiSerangBela: z.number(),
  nilaiKemantapan: z.number(),
  nilaiPenghayatan: z.number(),
  diskualifikasi: z.boolean().optional(),
})

export type SeniJuriGanda = z.infer<typeof seniJuriGandaSchema>

const seniJuriSchema = z.union([seniJuriTunggalReguSchema, seniJuriGandaSchema])

export type SeniJuri = z.infer<typeof seniJuriSchema>

const seniSkorAkhirSchema = z.looseObject({
  juriTeratas: seniJuriSchema,
  juriTerendah: seniJuriSchema,
  totalNilai: z.number(),
  nilaiTeratas: z.number(),
  nilaiTerendah: z.number(),
})

export type SeniSkorAkhir = z.infer<typeof seniSkorAkhirSchema>

const seniRelationSnapshotSchema = z.looseObject({
  id: z.number(),
  nama: z.string().nullable(),
})

const seniKategoriSnapshotSchema = z.looseObject({
  id: z.number(),
  nama: z.string(),
  jenis: z.string().nullable(),
})

export const seniLivePayloadSchema = z.looseObject({
  id: z.number().optional(),
  nomor_pool: z.number().nullable(),
  nomor_penampil: z.number().int().nullable(),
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

export interface SeniTimerCommand {
  command: 'start' | 'stop' | 'reset' | 'set' | (string & {})
  countdown?: number
}

export function isTunggalReguJuri(juri: SeniJuri): juri is SeniJuriTunggalRegu {
  return Array.isArray((juri as SeniJuriTunggalRegu).daftarNilai)
}

export function isGandaJuri(juri: SeniJuri): juri is SeniJuriGanda {
  const penalties = (juri as SeniJuriGanda).nilaiHukuman
  return typeof penalties === 'object' && penalties !== null
}
