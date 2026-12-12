import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import {
  addKelasWithPesilat,
  bracketUndianFor,
  createScheduleDb,
  seedDraw,
  type ScheduleDb,
} from './helpers'
import {
  BracketError,
  collectBracketUndians,
  generateJadwalForTournament,
  getTemplateBagan,
  mapMatchups,
  type MatchupTeam,
} from '../../../src/service/bracket'
import {
  findOrCreateUndianTanding,
  findTournament,
  listEliminasi,
  listKualifikasi,
  listPertandingan,
} from '../../../src/db/repos'

function slotsFor(n: number) {
  return 2 ** Math.ceil(Math.log2(n))
}

describe('single elimination', () => {
  it('puts each draw number in exactly one slot with no empty match', () => {
    for (let n = 2; n <= 50; n++) {
      const { matchups } = getTemplateBagan(n)
      expect(matchups.length * 2).toBe(slotsFor(n))
      expect(matchups.every(pair => pair.some(Boolean))).toBe(true)
      expect(matchups.flat().filter(Boolean).sort()).toEqual(
        Array.from({ length: n }, (_, i) => 'Undian:' + (i + 1)).sort(),
      )
    }
    expect(getTemplateBagan(5).matchups).toEqual([
      ['Undian:1', null], ['Undian:4', 'Undian:5'], ['Undian:2', null], ['Undian:3', null],
    ])
    expect(() => getTemplateBagan(1)).toThrow(BracketError)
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

      const expected = getTemplateBagan(n).matchups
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

      expect(phantoms).toBe(0)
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
