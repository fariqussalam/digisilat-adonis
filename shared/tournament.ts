import { z } from 'zod'
import { apiResponseSchema } from './http'

export const tournamentRowSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  // Scheduling flags drive the sidebar conditional links (Jadwal/Rekap).
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
})

export type TournamentRow = z.infer<typeof tournamentRowSchema>

export const tournamentListSchema = z.strictObject({
  tournaments: z.array(tournamentRowSchema),
})

export type TournamentList = z.infer<typeof tournamentListSchema>

export const tournamentListResponseSchema = apiResponseSchema(tournamentListSchema)

export const tournamentDetailSchema = z.strictObject({
  id: z.number().int(),
  nama: z.string(),
  tempat: z.string().nullable(),
  waktu: z.string().nullable(),
  logo_1: z.string().nullable(),
  logo_2: z.string().nullable(),
  jadwal_generated: z.number().int().min(0).max(1),
  jadwal_seni_generated: z.number().int().min(0).max(1),
  jumlah_gelanggang: z.number().int().nullable(),
  jumlah_pool: z.number().int().nullable(),
})

export type TournamentDetail = z.infer<typeof tournamentDetailSchema>

const tournamentWriteSchema = z.strictObject({
  nama: z.string().trim().min(1, 'Nama turnamen wajib diisi.').max(255, 'Nama turnamen terlalu panjang.'),
  tempat: z
    .string()
    .trim()
    .max(255, 'Tempat terlalu panjang.')
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value)),
  waktu: z
    .string()
    .trim()
    .max(255, 'Waktu terlalu panjang.')
    .nullish()
    .transform((value) => (value === undefined || value === null || value === '' ? null : value)),
})

export type TournamentWrite = z.output<typeof tournamentWriteSchema>

export const createTournamentBodySchema = tournamentWriteSchema
export type CreateTournamentBody = z.input<typeof createTournamentBodySchema>

export const updateTournamentBodySchema = z.strictObject({
  nama: z.string().trim().min(1, 'Nama turnamen wajib diisi.').max(255).optional(),
  tempat: z.string().trim().max(255).nullable().optional(),
  waktu: z.string().trim().max(255).nullable().optional(),
})

export type UpdateTournamentBody = z.infer<typeof updateTournamentBodySchema>

export const tournamentDetailResponseSchema = apiResponseSchema(
  z.strictObject({ tournament: tournamentDetailSchema }),
)

export const tournamentCommandResponseSchema = apiResponseSchema(
  z.strictObject({ success: z.literal(true) }),
)
