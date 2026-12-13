import { z } from 'zod'
import { apiResponseSchema } from './http'
import { kategoriSeniJenisSchema } from './kategori'

const undianTournamentSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type UndianTournament = z.infer<typeof undianTournamentSchema>

const undianKelasOptionSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

const undianKategoriSeniOptionSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: kategoriSeniJenisSchema,
})

const undianRelationSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

const undianNomorSchema = z.union([z.number().int(), z.literal('-')])

const undianRowSchema = z.strictObject({
  id: z.number().int(),
  type: z.enum(['tanding', 'seni']),
  tournament_id: z.number().int(),
  kelas_id: z.number().int().nullable(),
  kategori_seni_id: z.number().int().nullable(),
  draw_count: z.number().int(),
  is_locked: z.number().int().min(0).max(1),
})

const undianTandingPesilatSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  nomor_undian: undianNomorSchema,
  kelas: undianRelationSchema.nullable(),
  kontingen: undianRelationSchema.nullable(),
})

export type UndianTandingPesilat = z.infer<typeof undianTandingPesilatSchema>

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

const undianSeniPesilatSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
  nomor_undian: undianNomorSchema,
  kategoriSeni: undianKategoriSeniOptionSchema.nullable(),
  kontingen: undianRelationSchema.nullable(),
})

export type UndianSeniPesilat = z.infer<typeof undianSeniPesilatSchema>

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

const undianTypeSchema = z.enum(['tanding', 'seni'])

export const drawBodySchema = z.strictObject({
  type: undianTypeSchema,
  kategori_id: z.number().int().positive(),
})

export type DrawBody = z.infer<typeof drawBodySchema>

const undianResourceSchema = z.strictObject({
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

export const undianLockResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true), undian: undianResourceSchema }),
)
