/**
 * `GET /api/v2/screens/tournaments` against the golden legacy seed.
 *
 * Pins the screen payload the React tournament list consumes: oldest `id`
 * first, snake_case columns, exactly the five DTO fields, unauthenticated.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { JSON_CONTENT_TYPE } from '../../shared/http'
import { tournamentListResponseSchema, tournamentRowSchema, type TournamentRow } from '../../shared/tournament'
import { handleApi } from '../../src/api'
import { getTournamentList } from '../../src/domain/tournament'
import { importSeedIntoTemp, type TempImport } from '../db/helpers'

const SCREEN = '/api/v2/screens/tournaments'

const EXPECTED: TournamentRow[] = [
  {
    id: 5,
    nama: 'Pra Porda 2021',
    tempat: 'Jakarta ',
    waktu: '21 - 28 Januari 2021',
    is_active: 1,
    jadwal_generated: 1,
    jadwal_seni_generated: 1,
  },
  {
    id: 6,
    nama: 'POMNAS 2021',
    tempat: 'Makassar, Sulawesi Selatan',
    waktu: '29 Maret - 4 April 2021',
    is_active: 0,
    jadwal_generated: 0,
    jadwal_seni_generated: 0,
  },
  {
    id: 10,
    nama: 'Turnamen Pra Proda 2021',
    tempat: 'Makassar, Sulawesi Selatan',
    waktu: '27 - 30 Maret 2020',
    is_active: 0,
    jadwal_generated: 0,
    jadwal_seni_generated: 0,
  },
]

let imported: TempImport

beforeAll(() => {
  imported = importSeedIntoTemp()
})

afterAll(() => {
  imported.close()
})

async function loadScreen(path = SCREEN) {
  const response = await handleApi(new Request(`http://localhost${path}`), {
    database: imported.handle.db,
  })
  expect(response).not.toBeNull()
  return response!
}

describe('GET /api/v2/screens/tournaments', () => {
  it('returns 200 application/json with the success envelope', async () => {
    const response = await loadScreen()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe(JSON_CONTENT_TYPE)

    // The shared schema is the contract: parse must not throw.
    const body = tournamentListResponseSchema.parse(await response.json())
    expect(body.data.tournaments).toEqual(EXPECTED)
  })

  it('projects exactly the seven DTO fields per tournament', async () => {
    const body = tournamentListResponseSchema.parse(await (await loadScreen()).json())
    for (const tournament of body.data.tournaments) {
      expect(Object.keys(tournament).sort()).toEqual([
        'id',
        'is_active',
        'jadwal_generated',
        'jadwal_seni_generated',
        'nama',
        'tempat',
        'waktu',
      ])
      expect(tournamentRowSchema.parse(tournament)).toEqual(tournament)
    }
  })

  it('keeps the domain ordering (ascending id) and the single active tournament', async () => {
    const body = tournamentListResponseSchema.parse(await (await loadScreen()).json())
    const allIds = getTournamentList(imported.handle.db).map((row) => row.id)
    expect(body.data.tournaments.map((row) => row.id)).toEqual(allIds)
    expect(body.data.tournaments.filter((row) => row.is_active === 1).map((row) => row.id)).toEqual([5])
  })

  it('answers the same payload for a query string and a trailing slash', async () => {
    const withQuery = tournamentListResponseSchema.parse(
      await (await loadScreen(`${SCREEN}?refresh=1`)).json(),
    )
    const withSlash = tournamentListResponseSchema.parse(await (await loadScreen(`${SCREEN}/`)).json())
    expect(withQuery.data.tournaments).toEqual(EXPECTED)
    expect(withSlash.data.tournaments).toEqual(EXPECTED)
  })
})
