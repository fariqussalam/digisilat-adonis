/**
 * Bracket generation matrix — template parity (n=2..19), deterministic fallback
 * (n>=20), BYE/phantom behaviour, round/feeder integrity and transactional
 * generation.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import {
  addKelasWithPesilat,
  bracketUndianFor,
  createScheduleDb,
  goldenTemplateBaganSetting,
  seedDraw,
  type ScheduleDb,
} from './helpers'
import {
  BracketError,
  buildFallbackMatchups,
  collectBracketUndians,
  FALLBACK_MIN_PESERTA,
  generateJadwalForTournament,
  getTemplateBagan,
  mapMatchups,
  nextPowerOfTwo,
  parseTemplateBaganSetting,
  standardSeedOrder,
  TEMPLATE_MAX_PESERTA,
  TEMPLATE_MIN_PESERTA,
  type MatchupTeam,
} from '../../../src/service/bracket'
import {
  findOrCreateUndianTanding,
  findTournament,
  listEliminasi,
  listKualifikasi,
  listPertandingan,
} from '../../../src/db/repos'

const templateSetting = goldenTemplateBaganSetting()
const templateJson = parseTemplateBaganSetting(templateSetting)!

function slotsFor(n: number): number {
  return nextPowerOfTwo(Math.max(n, 2))
}

function expectedTemplateMatchups(n: number): MatchupTeam[][] {
  return (templateJson.brackets[String(n)]!.data.teams as MatchupTeam[][]) ?? []
}

function expectedMatchupsFor(n: number): MatchupTeam[][] {
  return n <= TEMPLATE_MAX_PESERTA ? expectedTemplateMatchups(n) : buildFallbackMatchups(n)
}

describe('TEMPLATE_BAGAN (n = 2..19, verbatim legacy template)', () => {
  it('parses the golden setting and exposes exactly the 2..19 brackets', () => {
    expect(Object.keys(templateJson.brackets).map(Number).sort((a, b) => a - b)).toEqual(
      Array.from({ length: TEMPLATE_MAX_PESERTA - TEMPLATE_MIN_PESERTA + 1 }, (_, i) => i + 2),
    )
  })

  for (let n = TEMPLATE_MIN_PESERTA; n <= TEMPLATE_MAX_PESERTA; n++) {
    it(`n=${n}: matchups are the template verbatim; slots/byes/matches invariants hold`, () => {
      const bagan = getTemplateBagan(n, { settingValue: templateSetting })
      const expected = expectedTemplateMatchups(n)
      expect(bagan.jumlahPeserta).toBe(n)
      expect(bagan.matchups).toEqual(expected)

      const slots = slotsFor(n)
      const byes = slots - n
      expect(bagan.matchups.length).toBe(slots / 2)
      const nullCells = bagan.matchups.flat().filter((team) => team === null).length
      expect(nullCells).toBe(byes)
    })
  }

  it('rejects n < 2 and a missing template entry with typed errors', () => {
    expect(() => getTemplateBagan(1, { settingValue: templateSetting })).toThrow(BracketError)
    expect(() => getTemplateBagan(0, { settingValue: templateSetting })).toThrow(BracketError)
    expect(() => getTemplateBagan(2, { settingValue: '{"brackets":{}}' })).toThrow(BracketError)
    expect(() => getTemplateBagan(2, { settingValue: 'not json' })).toThrow(BracketError)
  })
})

describe('deterministic fallback bracket (n >= 20)', () => {
  it('starts at 20 and is a standard seeded power-of-two bracket', () => {
    expect(FALLBACK_MIN_PESERTA).toBe(20)
    for (let n = 20; n <= 40; n++) {
      const matchups = buildFallbackMatchups(n)
      const slots = slotsFor(n)
      expect(matchups.length).toBe(slots / 2)
      expect(matchups.flat().filter((team) => team === null).length).toBe(slots - n)
      const seeds = matchups.flat().filter((team): team is string => team !== null)
      expect(seeds.length).toBe(n)
      // Exactly one cell per seed, in classic bracket order.
      expect(new Set(seeds).size).toBe(n)
      for (const seed of seeds) expect(seed).toMatch(/^Undian:\d+$/)
      // Adjacent pairs are the standard seed pairs.
      const order = standardSeedOrder(slots)
      expect(matchups.map((pair) => pair.map((team) => (team ? Number(team.split(':')[1]) : null)))).toEqual(
        Array.from({ length: slots / 2 }, (_, index) => [
          order[index * 2]!,
          order[index * 2 + 1]!,
        ]).map((pair) => pair.map((seed) => (seed > n ? null : seed))),
      )
    }
  })

  it('is deterministic and matches the classic 8-slot order', () => {
    expect(standardSeedOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6])
    expect(standardSeedOrder(16)).toEqual([1, 16, 8, 9, 4, 13, 5, 12, 2, 15, 7, 10, 3, 14, 6, 11])
    expect(buildFallbackMatchups(20)).toEqual(buildFallbackMatchups(20))
    expect(buildFallbackMatchups(23)).toEqual(buildFallbackMatchups(23))
  })

  it('getTemplateBagan(20+) uses the fallback when the setting stops at 19', () => {
    const bagan = getTemplateBagan(20, { settingValue: templateSetting })
    expect(bagan).toEqual({ jumlahPeserta: 20, matchups: buildFallbackMatchups(20) })
  })
})

describe('mapMatchups (loose nomor_undian lookup)', () => {
  it('maps "Undian:k" to the pesilat id key and keeps null/undefined slots', () => {
    const bagan = { jumlahPeserta: 4, matchups: [['Undian:1', 'Undian:2'], ['Undian:3', 'Undian:4']] }
    const mapped = mapMatchups(
      { id: 1, kelas_id: 1, jumlahPeserta: 4, peserta: { '11': 1, '12': 2, '13': 3, '14': 4 } },
      bagan,
    )
    expect(mapped).toEqual([
      ['11', '12'],
      ['13', '14'],
    ])

    const withMissing = mapMatchups(
      { id: 1, kelas_id: 1, jumlahPeserta: 3, peserta: { '11': 1, '12': 3 } },
      { jumlahPeserta: 3, matchups: [['Undian:1', null], ['Undian:2', 'Undian:3']] },
    )
    expect(withMissing).toEqual([['11', null], [undefined, '12']])
  })
})

/** Full generation matrix, one class per n in the same tournament (one transaction). */
interface MatrixCase {
  n: number
  kelasId: number
  undianId: number
  pesertaIds: number[]
  nomor: Record<number, number>
}

describe('generation matrix n = 2..20 (deterministic draws)', () => {
  const caseNumbers = Array.from({ length: 19 }, (_, index) => index + 2)
  let db: ScheduleDb
  let cases: MatrixCase[] = []
  let createdCount = 0

  beforeAll(() => {
    db = createScheduleDb()
    cases = caseNumbers.map((n) => {
      const { kelasId, pesilatIds } = addKelasWithPesilat(db, n, `Kelas ${n}`)
      const draw = seedDraw(db, kelasId, pesilatIds, 1000 + n)
      return { n, kelasId, undianId: draw.undianId, pesertaIds: pesilatIds, nomor: draw.nomorByPesilat }
    })
    const created = generateJadwalForTournament(
      cases.map((testCase) => bracketUndianFor(db, testCase.kelasId, testCase.undianId)),
      { id: db.tournamentId },
      db.handle.db,
    )
    createdCount = created.length
  })

  afterAll(() => {
    db.close()
  })

  it('created exactly slots-1 matches per class and flagged the tournament once', () => {
    expect(createdCount).toBe(cases.reduce((total, testCase) => total + slotsFor(testCase.n) - 1, 0))
    expect(findTournament(db.tournamentId, db.handle.db)!.jadwal_generated).toBe(1)
  })

  it('collectBracketUndians reproduces the controller input map', () => {
    const undians = collectBracketUndians(db.tournamentId, db.handle.db)
    expect(undians.length).toBe(cases.length)
    for (const testCase of cases) {
      const undian = undians.find((row) => row.id === testCase.undianId)!
      expect(undian.kelas_id).toBe(testCase.kelasId)
      expect(undian.jumlahPeserta).toBe(testCase.n)
      expect(Object.keys(undian.peserta).length).toBe(testCase.n)
      for (const [pesilatId, nomorUndian] of Object.entries(undian.peserta)) {
        expect(nomorUndian).toBe(testCase.nomor[Number(pesilatId)]!)
      }
    }
  })

  for (const n of caseNumbers) {
    it(`n=${n}: round structure, byes, phantoms, feeders and participants`, () => {
      const testCase = cases.find((row) => row.n === n)!
      const { kelasId, nomor } = testCase
      const rows = listPertandingan({ tournamentId: db.tournamentId, kelasId }, db.handle.db).sort(
        (a, b) => a.id - b.id,
      )
      const slots = slotsFor(n)
      expect(rows.length).toBe(slots - 1)
      const rounds = Math.ceil(Math.log2(slots))
      expect(Math.max(...rows.map((row) => row.ronde))).toBe(rounds)

      const expected = expectedMatchupsFor(n)
      const round1 = rows.filter((row) => row.ronde === 1)
      expect(round1.length).toBe(slots / 2)

      let phantoms = 0
      let singleByes = 0
      round1.forEach((row, index) => {
        expect(row.jenis).toBe('KUALIFIKASI')
        expect(row.undian_id).toBe(testCase.undianId)
        const kualifikasi = listKualifikasi(row.id, db.handle.db)!
        expect(kualifikasi).toBeDefined()
        const matchup = expected[index]!
        const resolve = (team: MatchupTeam): number | null => {
          if (team === null) return null
          const nomorUndian = Number(team.split(':')[1])
          const entry = Object.entries(nomor).find(([, no]) => no === nomorUndian)
          return entry ? Number(entry[0]) : null
        }
        const expectedRed = resolve(matchup[0]!)
        const expectedBlue = resolve(matchup[1]!)
        expect(kualifikasi.merah_id).toBe(expectedRed)
        expect(kualifikasi.biru_id).toBe(expectedBlue)

        if (expectedRed === null && expectedBlue === null) {
          phantoms++
          expect(row.status).toBe('SELESAI')
          expect(row.pemenang).toBe('BIRU')
          expect(row.alasan_kemenangan).toBe('MENANG_BYE')
          expect(row.alasan_kemenangan_label).toBe('Menang BYE')
        } else if (expectedRed === null) {
          singleByes++
          expect(row.status).toBe('SELESAI')
          expect(row.pemenang).toBe('BIRU')
          expect(row.alasan_kemenangan).toBe('MENANG_BYE')
        } else if (expectedBlue === null) {
          singleByes++
          expect(row.status).toBe('SELESAI')
          expect(row.pemenang).toBe('MERAH')
          expect(row.alasan_kemenangan).toBe('MENANG_BYE')
        } else {
          expect(row.status).toBe('BELUM_DIMULAI')
          expect(row.pemenang).toBeNull()
          expect(row.alasan_kemenangan).toBeNull()
        }
      })

      // The classic n=5/9/10 templates contain full [null,null] phantom pairs;
      // the >=20 fallback never does.
      if (n === 5) expect(phantoms).toBe(1)
      if (n === 9) expect(phantoms).toBe(3)
      if (n === 10) expect(phantoms).toBe(2)
      if (n >= 20) expect(phantoms).toBe(0)
      expect(singleByes + phantoms * 2).toBe(slots - n)

      // Later rounds: ELIMINASI feeding the two adjacent matches of the previous round.
      for (let ronde = 2; ronde <= rounds; ronde++) {
        const previous = rows.filter((row) => row.ronde === ronde - 1)
        const current = rows.filter((row) => row.ronde === ronde)
        expect(current.length).toBe(previous.length / 2)
        current.forEach((row, index) => {
          expect(row.jenis).toBe('ELIMINASI')
          const eliminasi = listEliminasi(row.id, db.handle.db)!
          expect(eliminasi.pemenang_a_id).toBe(previous[index * 2]!.id)
          expect(eliminasi.pemenang_b_id).toBe(previous[index * 2 + 1]!.id)
          expect(row.feeder_a_id).toBe(previous[index * 2]!.id)
          expect(row.feeder_b_id).toBe(previous[index * 2 + 1]!.id)
        })
      }
    })
  }
})

describe('transactional generation', () => {
  it('rolls back every class when one class has an empty draw', () => {
    const db = createScheduleDb()
    const first = addKelasWithPesilat(db, 3, 'Valid')
    const firstDraw = seedDraw(db, first.kelasId, first.pesilatIds, 5)
    const empty = addKelasWithPesilat(db, 0, 'Kosong')

    expect(() =>
      generateJadwalForTournament(
        [
          bracketUndianFor(db, first.kelasId, firstDraw.undianId),
          bracketUndianFor(
            db,
            empty.kelasId,
            findOrCreateUndianTanding(db.tournamentId, empty.kelasId, db.handle.db).id,
          ),
        ],
        { id: db.tournamentId },
        db.handle.db,
      ),
    ).toThrow(BracketError)

    expect(listPertandingan({ tournamentId: db.tournamentId }, db.handle.db)).toEqual([])
    expect(findTournament(db.tournamentId, db.handle.db)!.jadwal_generated).toBe(0)
    db.close()
  })

  it('does not flag the tournament when no class has a draw', () => {
    const db = createScheduleDb()
    expect(generateJadwalForTournament([], { id: db.tournamentId }, db.handle.db)).toEqual([])
    expect(findTournament(db.tournamentId, db.handle.db)!.jadwal_generated).toBe(0)
    db.close()
  })
})
