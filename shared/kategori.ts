import { z } from 'zod'
import { apiResponseSchema } from './http'
import { tournamentRowSchema } from './tournament'

const kategoriMasterRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
})

export type KategoriMasterRow = z.infer<typeof kategoriMasterRowSchema>

const kategoriTypeGroupSchema = z.strictObject({
  type: z.enum(['KONTINGEN', 'KELAS', 'JABATAN']),
  name: z.string(),
  list: z.array(kategoriMasterRowSchema),
})

export type KategoriTypeGroup = z.infer<typeof kategoriTypeGroupSchema>

export const kategoriSeniJenisSchema = z.enum(['TUNGGAL', 'GANDA', 'REGU'])

export type KategoriSeniJenis = z.infer<typeof kategoriSeniJenisSchema>

const kategoriSeniRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  jenis: kategoriSeniJenisSchema,
})

export type KategoriSeniRow = z.infer<typeof kategoriSeniRowSchema>

export const kategoriListSchema = z.strictObject({
  tournament: tournamentRowSchema,
  typeList: z.array(kategoriTypeGroupSchema),
  kategoriSeniList: z.array(kategoriSeniRowSchema),
})

export type KategoriList = z.infer<typeof kategoriListSchema>

export const kategoriListResponseSchema = apiResponseSchema(kategoriListSchema)

export const kategoriTypeSchema = z.enum(['KONTINGEN', 'KELAS', 'SENI', 'JABATAN'])

export type KategoriType = z.infer<typeof kategoriTypeSchema>

const kategoriResourceSchema = z.strictObject({
  id: z.number().int(),
  type: kategoriTypeSchema,
  nama: z.string(),
  jenis: kategoriSeniJenisSchema.nullable(),
})

export type KategoriResource = z.infer<typeof kategoriResourceSchema>

export const kategoriResourceResponseSchema = apiResponseSchema(
  z.strictObject({ kategori: kategoriResourceSchema }),
)

export const kategoriWriteBodySchema = z
  .strictObject({
    type: kategoriTypeSchema,
    nama: z.string().trim().min(1, 'Nama wajib diisi.').max(255, 'Nama terlalu panjang.'),
    jenis: kategoriSeniJenisSchema.optional(),
  })
  .superRefine((value, context) => {
    if (value.type === 'SENI' && value.jenis === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['jenis'],
        message: 'Jenis kategori seni wajib diisi.',
      })
    }
    if (value.type !== 'SENI' && value.jenis !== undefined) {
      context.addIssue({
        code: 'custom',
        path: ['jenis'],
        message: 'Jenis hanya berlaku untuk kategori seni.',
      })
    }
  })

export type KategoriWriteBody = z.input<typeof kategoriWriteBodySchema>

export const kategoriCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)
