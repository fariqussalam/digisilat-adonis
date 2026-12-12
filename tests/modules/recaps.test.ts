/**
 * Typed recap reads — seeded winner reconciliation, the documented medal error,
 * the repaired medal table, and empty/incomplete tournaments.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { apiErrorSchema } from '../../shared/http'
import {
  REKAP_JUARA_API_PATH,
  REKAP_MEDALI_API_PATH,
  REKAP_MEDALI_SENI_API_PATH,
  rekapJuaraResponseSchema,
  rekapMedaliResponseSchema,
} from '../../shared/jadwal'
import { createApiModule } from '../../src/modules/api'
import { generateTandingSchedule } from '../../src/modules/schedules/service'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const ORIGIN = 'http://127.0.0.1:3333'

let imported: TempImport
let api: ReturnType<typeof createApiModule>

beforeEach(() => {
  imported = importSeedIntoTemp()
  api = createApiModule({ database: () => imported.handle.db })
})

afterEach(() => {
  imported.close()
})

async function get(path: string): Promise<Response> {
  return api.fetch(
    new Request(`${ORIGIN}${path}`, { headers: { accept: 'application/json' } }),
  )
}

function setActive(id: number | null): void {
  imported.handle.client.exec('UPDATE tournament SET is_active = 0')
  if (id !== null) imported.handle.client.exec(`UPDATE tournament SET is_active = 1 WHERE id = ${id}`)
}

/** Six synthetic entrants: 2 and 7 receive BYEs; 4 and 6 win qualifiers.
 * Semifinal winners are 2 and 7; 2 wins the final. */
function finishSyntheticBracket(): void {
  const sql = imported.handle.client
  sql.exec('DELETE FROM pertandingan WHERE tournament_id = 5; UPDATE tournament SET jadwal_generated = 0 WHERE id = 5')
  generateTandingSchedule(imported.handle.db)
  const ids = (round: number) => sql.query<{ id: number }, [number]>(
    'SELECT id FROM pertandingan WHERE kelas_id = 3 AND ronde = ? ORDER BY id',
  ).all(round).map((row) => row.id)
  const round1 = ids(1)
  const round2 = ids(2)
  for (const id of [round1[1]!, round1[2]!]) sql.run("UPDATE pertandingan SET pemenang = 'BIRU' WHERE id = ?", [id])
  sql.run("UPDATE pertandingan SET pemenang = 'MERAH' WHERE id = ?", [round2[0]!])
  sql.run("UPDATE pertandingan SET pemenang = 'BIRU' WHERE id = ?", [round2[1]!])
  sql.run("UPDATE pertandingan SET pemenang = 'MERAH' WHERE id = ?", [ids(3)[0]!])
}

describe('GET /api/recaps/juara', () => {
  it('reconciles synthetic winners and leaves an incomplete class empty', async () => {
    finishSyntheticBracket()
    const response = await get(REKAP_JUARA_API_PATH)
    expect(response.status).toBe(200)
    const body = rekapJuaraResponseSchema.parse(await response.json())
    expect(body.data.tournament).toMatchObject({ id: 5, nama: 'Piala Contoh' })
    const kelas3 = body.data.juaraList.find((row) => row.kelas.id === 3)!
    expect(kelas3.juara1).toEqual({ nama: 'Atlet 2', kontingen: 'kontingen 2' })
    expect(kelas3.juara2).toEqual({ nama: 'Atlet 7', kontingen: 'kontingen 7' })
    expect(kelas3.juara3.map((row) => row?.nama)).toEqual(['Atlet 4', 'Atlet 6'])
    const kelas5 = body.data.juaraList.find((row) => row.kelas.id === 5)!
    expect(kelas5.juara1).toBeNull()
    expect(kelas5.juara2).toBeNull()
  })

  it('returns an empty recap for a tournament with no matches', async () => {
    setActive(6)
    const response = await get(REKAP_JUARA_API_PATH)
    expect(response.status).toBe(200)
    const body = rekapJuaraResponseSchema.parse(await response.json())
    expect(body.data.tournament.id).toBe(6)
    expect(body.data.juaraList).toEqual([])
  })

  it('answers 404 when no tournament is active', async () => {
    setActive(null)
    const response = await get(REKAP_JUARA_API_PATH)
    expect(response.status).toBe(404)
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe('NOT_FOUND')
  })
})

describe('GET /api/recaps/medali', () => {
  it('rejects a medalist attached to another tournament', async () => {
    finishSyntheticBracket()
    imported.handle.client.exec("INSERT INTO kontingen(id,nama,tournament_id) VALUES (100,'Asing',6); UPDATE pesilat SET kontingen_id=100 WHERE id=2")
    const response = await get(REKAP_MEDALI_API_PATH)
    expect(response.status).toBe(500)
    expect(apiErrorSchema.parse(await response.json()).error.code).toBe('INTERNAL')
  })

  it('counts the synthetic placements and totals', async () => {
    finishSyntheticBracket()
    const response = await get(REKAP_MEDALI_API_PATH)
    expect(response.status).toBe(200)
    const body = rekapMedaliResponseSchema.parse(await response.json())
    expect(body.data.kelasList.map((row) => row.kelas_id)).toEqual([3, 5])
    expect(body.data.rekapList['2']!.jumlah).toEqual({ emas: 1, perak: 0, perunggu: 0, total: 1 })
    expect(body.data.rekapList['7']!.jumlah).toEqual({ emas: 0, perak: 1, perunggu: 0, total: 1 })
    for (const id of ['4', '6']) expect(body.data.rekapList[id]!.jumlah).toEqual({ emas: 0, perak: 0, perunggu: 1, total: 1 })
    for (const row of Object.values(body.data.rekapList)) {
      expect(Object.keys(row.jumlahPerKelas).sort()).toEqual(['3', '5'])
      expect(row.jumlah.total).toBe(row.jumlah.emas + row.jumlah.perak + row.jumlah.perunggu)
    }
  })

  it('returns zeroed rows for an empty tournament', async () => {
    setActive(6)
    const response = await get(REKAP_MEDALI_API_PATH)
    expect(response.status).toBe(200)
    const body = rekapMedaliResponseSchema.parse(await response.json())
    expect(body.data.kelasList).toEqual([])
    expect(body.data.kontingenList).toEqual([])
    expect(body.data.rekapList).toEqual({})
  })
})

describe('GET /api/recaps/medali-seni', () => {
  it('answers the documented 501 with the error envelope', async () => {
    const response = await get(REKAP_MEDALI_SENI_API_PATH)
    expect(response.status).toBe(501)
    const body = apiErrorSchema.parse(await response.json())
    expect(body.error.code).toBe('INTERNAL')
    expect(body.error.message).toContain('tidak pernah ada')
  })
})
