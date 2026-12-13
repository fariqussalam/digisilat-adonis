import { z } from 'zod'
import { apiResponseSchema } from './http'
import { tournamentRowSchema } from './tournament'

export const pesertaTypeSchema = z.enum(['tanding', 'seni', 'official'])

export type PesertaType = z.infer<typeof pesertaTypeSchema>

const pesertaOptionSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type PesertaOption = z.infer<typeof pesertaOptionSchema>

const pesertaTandingRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  kelas: pesertaOptionSchema.nullable(),
  kontingen: pesertaOptionSchema.nullable(),
})

export type PesertaTandingRow = z.infer<typeof pesertaTandingRowSchema>

const pesertaSeniRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
  kategoriSeni: pesertaOptionSchema.nullable(),
  kontingen: pesertaOptionSchema.nullable(),
})

export type PesertaSeniRow = z.infer<typeof pesertaSeniRowSchema>

const pesertaOfficialRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  kontingen: pesertaOptionSchema.nullable(),
  jabatan: pesertaOptionSchema.nullable(),
})

export type PesertaOfficialRow = z.infer<typeof pesertaOfficialRowSchema>

export const pesertaTandingListSchema = z.strictObject({
  tournament: tournamentRowSchema,
  pesilatList: z.array(pesertaTandingRowSchema),
})

export type PesertaTandingList = z.infer<typeof pesertaTandingListSchema>

export const pesertaSeniListSchema = z.strictObject({
  tournament: tournamentRowSchema,
  pesilatList: z.array(pesertaSeniRowSchema),
})

export type PesertaSeniList = z.infer<typeof pesertaSeniListSchema>

export const pesertaOfficialListSchema = z.strictObject({
  tournament: tournamentRowSchema,
  officialList: z.array(pesertaOfficialRowSchema),
})

export type PesertaOfficialList = z.infer<typeof pesertaOfficialListSchema>

const pesertaTandingListResponseSchema = apiResponseSchema(pesertaTandingListSchema)
const pesertaSeniListResponseSchema = apiResponseSchema(pesertaSeniListSchema)
const pesertaOfficialListResponseSchema = apiResponseSchema(pesertaOfficialListSchema)

export type PesertaTandingListResponse = z.infer<typeof pesertaTandingListResponseSchema>
export type PesertaSeniListResponse = z.infer<typeof pesertaSeniListResponseSchema>
export type PesertaOfficialListResponse = z.infer<typeof pesertaOfficialListResponseSchema>

const pesertaEditRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string().nullable(),
  kontingen_id: z.number().int().nullable(),
  kelas_id: z.number().int().nullable(),
  kategori_seni_id: z.number().int().nullable(),
  jabatan_id: z.number().int().nullable(),
})

export type PesertaEditRow = z.infer<typeof pesertaEditRowSchema>

export const pesertaFormSchema = z.strictObject({
  tournament: tournamentRowSchema,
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

const pesertaGroupTandingSchema = z.strictObject({
  tournament: tournamentRowSchema,
  type: z.literal('tanding'),
  kontingenList: z.array(pesertaOptionSchema),
  kelasList: z.array(pesertaOptionSchema),
})

const pesertaGroupSeniSchema = z.strictObject({
  tournament: tournamentRowSchema,
  type: z.null(),
  kontingenList: z.array(pesertaOptionSchema),
  kategoriList: z.array(pesertaOptionSchema),
})

export const pesertaGroupFormSchema = z.union([pesertaGroupTandingSchema, pesertaGroupSeniSchema])

export type PesertaGroupForm = z.infer<typeof pesertaGroupFormSchema>

export const pesertaGroupFormResponseSchema = apiResponseSchema(pesertaGroupFormSchema)

const pesertaResourceSchema = z.strictObject({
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

export const pesertaWriteBodySchema = z.strictObject({
  nama: z.string().trim().min(1, 'Nama wajib diisi.').max(255, 'Nama terlalu panjang.'),
  kontingen_id: z.number().int().positive().nullable().optional(),
  kelas_id: z.number().int().positive().nullable().optional(),
  kategori_seni_id: z.number().int().positive().nullable().optional(),
  jabatan_id: z.number().int().positive().nullable().optional(),
})

export type PesertaWriteBody = z.infer<typeof pesertaWriteBodySchema>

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

const pesertaGroupResultSchema = z.strictObject({
  inserted: z.number().int().min(0),
  participants: z.array(
    z.strictObject({ id: z.number().int(), nama: z.string().nullable() }),
  ),
})

export type PesertaGroupResult = z.infer<typeof pesertaGroupResultSchema>

export const pesertaGroupResultResponseSchema = apiResponseSchema(pesertaGroupResultSchema)

export const pesertaCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)

export const pesertaAnyListResponseSchema = apiResponseSchema(
  z.union([pesertaTandingListSchema, pesertaSeniListSchema, pesertaOfficialListSchema]),
)
