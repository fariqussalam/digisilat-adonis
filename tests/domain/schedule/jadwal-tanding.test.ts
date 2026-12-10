/**
 * `jadwal-tanding` domain behaviour against the golden seed: legacy list shape,
 * GET-side-effect removal, status mapping, bye derivation, filters, page
 * grouping, mutations, bracket-info reconstruction, get-nilai and DOCX prints.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import JSZip from 'jszip'
import { addKelasWithPesilat, createScheduleDb, openGoldenSeed, pertandinganRows } from './helpers'
import type { TempImport } from '../../db/helpers'
import {
  createKualifikasi,
  createPertandingan,
  updatePertandingan,
} from '../../../src/db/repos'
import {
  buildCetakJadwalGelanggang,
  buildCetakSemuaJadwal,
  getBracketInfo,
  getJadwalTandingPage,
  getNilai,
  getPertandinganAktif,
  getPertandinganGelanggang,
  getPertandinganList,
  getPertandinganStatus,
  prosesPertandingan,
  resetGelanggang,
  ScheduleError,
  sortJadwalRows,
  toJadwalRow,
  updateGelanggang,
  updatePartai,
} from '../../../src/domain/jadwal-tanding'
import { findPertandingan, findTournament, listPertandingan } from '../../../src/db/repos'

async function documentText(docx: Buffer): Promise<string> {
  expect(docx.subarray(0, 2).toString()).toBe('PK')
  const zip = await JSZip.loadAsync(new Uint8Array(docx))
  const entry = zip.file('word/document.xml')
  if (!entry) throw new Error('rendered DOCX has no word/document.xml')
  const xml = await entry.async('string')
  return xml.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'")
}

describe('getPertandinganList / prosesPertandingan', () => {
  let seed: TempImport
  beforeAll(() => {
    seed = openGoldenSeed()
  })
  afterAll(() => seed.close())

  it('matches the captured legacy list: orphan #11 and phantom #17 are dropped', () => {
    const list = getPertandinganList({}, 5, true, seed.handle.db)
    expect(list.map((row) => row.id)).toEqual([12, 13, 14, 15, 16, 18, 19, 20, 21])
    expect(Object.keys(list[0]!)).toEqual([
      'id',
      'created_at',
      'updated_at',
      'tanggal_pertandingan',
      'skor_merah',
      'skor_biru',
      'pemenang',
      'alasan_kemenangan',
      'status',
      'tournament_id',
      'kelas_id',
      'ronde',
      'data_pertandingan',
      'jenis',
      'nomor_gelanggang',
      'nomor_partai',
      'merah',
      'biru',
      'kelas',
    ])
  })

  it('maps status strings, including the unknown fallback', () => {
    expect(getPertandinganStatus('BELUM_DIMULAI')).toEqual({ name: 'BELUM_DIMULAI', value: 'Belum Dimulai' })
    expect(getPertandinganStatus('BERJALAN')).toEqual({ name: 'BERJALAN', value: 'Sedang Berjalan' })
    expect(getPertandinganStatus('SELESAI')).toEqual({ name: 'SELESAI', value: 'Selesai' })
    // Legacy returned undefined here and `status.value` threw in the Edge view.
    expect(getPertandinganStatus('SEMENTARA_BERJALAN')).toEqual({
      name: 'BELUM_DIMULAI',
      value: 'Belum Dimulai',
    })
    expect(getPertandinganStatus(null)).toEqual({ name: 'BELUM_DIMULAI', value: 'Belum Dimulai' })
  })

  it('derives the bye winner of a match fed by a double-null KUALIFIKASI', () => {
    const row20 = getPertandinganList({ kelas: 5 }, 5, true, seed.handle.db).find((row) => row.id === 20)!
    expect(row20.merah).toEqual({ isBye: true })
    expect(row20.biru && 'nama' in row20.biru ? row20.biru.nama : null).toBe('Abdullah Hosea')
    expect(row20.pemenang).toBe('BIRU')
    expect(row20.status).toEqual({ name: 'SELESAI', value: 'Selesai' })
    expect(row20.alasan_kemenangan).toBeNull()
  })

  it('does not write during a GET (no read-path bye persistence)', () => {
    const before = pertandinganRows(seed, 5)
    const list = getPertandinganList({}, 5, true, seed.handle.db)
    getJadwalTandingPage({ id: 5, jumlah_gelanggang: 2 }, { kelas: null }, seed.handle.db)
    for (const row of list) prosesPertandingan(findPertandingan(row.id, seed.handle.db)!, seed.handle.db)
    const after = pertandinganRows(seed, 5)
    expect(after).toEqual(before)
    // The legacy GET wrote SELESAI/BIRU into an unresolved match; #21 must stay untouched.
    expect(findPertandingan(21, seed.handle.db)!.status).toBe('BELUM_DIMULAI')
    expect(findPertandingan(21, seed.handle.db)!.pemenang).toBeNull()
  })

  it('re-derives participants with the frozen snapshot shape', () => {
    const list = getPertandinganList({ kelas: 3 }, 5, true, seed.handle.db)
    const row12 = list.find((row) => row.id === 12)!
    expect(row12.merah).toMatchObject({ id: 5, nama: 'Okky Muharia' })
    expect(row12.biru).toMatchObject({ id: 8, nama: 'Fikri Syahrul Atiyasari' })
    const merah = row12.merah as { kontingen: { nama: string; tournament_id: number | null } }
    // Seeded kontingen#5 belongs to the deleted tournament 3; the legacy value is restored.
    expect(merah.kontingen.nama).toBe('Sulawesi Selatan')
    expect(merah.kontingen.tournament_id).toBe(3)
    expect(row12.alasan_kemenangan).toBe('Menang Teknk')
    expect(row12.kelas!.nama).toBe('A Putra 1')
    expect(row12.data_pertandingan).toBeNull()
  })

  it('honours the legacy filters', () => {
    expect(getPertandinganList({ kelas: 3 }, 5, true, seed.handle.db).map((row) => row.id)).toEqual([
      12, 13, 14,
    ])
    expect(getPertandinganList({ kelas: 'all' }, 5, true, seed.handle.db).length).toBe(9)
    expect(getPertandinganList({ kelas: null }, 5, true, seed.handle.db).length).toBe(9)
    expect(
      getPertandinganGelanggang(1, 5, seed.handle.db).map((row) => row.id),
    ).toEqual([13, 14, 18])
    expect(
      getPertandinganList({ nomor_gelanggang: 2 }, 5, true, seed.handle.db),
    ).toEqual([])
  })

  it('finds the active match per venue and tournament-wide', () => {
    expect(getPertandinganAktif(1, 5, seed.handle.db)!.id).toBe(18)
    expect(getPertandinganAktif(2, 5, seed.handle.db)).toBeNull()
    // First BERJALAN row in insertion order (rows 16 and 18 are both BERJALAN).
    expect(getPertandinganAktif(5, seed.handle.db)!.id).toBe(16)
  })

  it('uses the injected database for both getPertandinganAktif call shapes', () => {
    const db = createScheduleDb()
    const { kelasId, pesilatIds } = addKelasWithPesilat(db, 2, 'Aktif')
    const match = createPertandingan(
      { tournament_id: db.tournamentId, kelas_id: kelasId, jenis: 'KUALIFIKASI', ronde: 1 },
      db.handle.db,
    )
    createKualifikasi(
      { pertandingan_id: match.id, merah_id: pesilatIds[0]!, biru_id: pesilatIds[1]! },
      db.handle.db,
    )
    updatePertandingan(match.id, { status: 'BERJALAN', nomor_gelanggang: 3 }, db.handle.db)
    expect(getPertandinganAktif(db.tournamentId, db.handle.db)!.id).toBe(match.id)
    expect(getPertandinganAktif(3, db.tournamentId, db.handle.db)!.id).toBe(match.id)
    expect(getPertandinganAktif(1, db.tournamentId, db.handle.db)).toBeNull()
    db.close()
  })
})

describe('jadwal/tanding page locals', () => {
  let seed: TempImport
  beforeAll(() => {
    seed = openGoldenSeed()
  })
  afterAll(() => seed.close())

  it('groups rounds ascending and builds the gelanggang map', () => {
    const page = getJadwalTandingPage(
      { id: 5, jumlah_gelanggang: 2 },
      { kelas: null },
      seed.handle.db,
    )
    expect(page.kelasList.length).toBe(22)
    expect(page.kelas).toBeNull()
    expect(page.rondePertandinganList.map((group) => group.ronde)).toEqual([1, 2, 3])
    expect(page.rondePertandinganList[0]!.pertandinganList.map((row) => row.id)).toEqual([
      12, 13, 15, 16, 18,
    ])
    expect(page.rondePertandinganList[1]!.pertandinganList.map((row) => row.id)).toEqual([
      14, 19, 20,
    ])
    expect(page.rondePertandinganList[2]!.pertandinganList.map((row) => row.id)).toEqual([21])
    expect(Object.keys(page.gelanggangMap)).toEqual(['1', '2'])
    expect(page.gelanggangMap['1']!.map((row) => row.id)).toEqual([13, 14, 18])
    expect(page.gelanggangMap['2']).toEqual([])
  })

  it('respects the kelas query and hides the map when jumlah_gelanggang is 0', () => {
    const kelasPage = getJadwalTandingPage({ id: 5, jumlah_gelanggang: 2 }, { kelas: '3' }, seed.handle.db)
    expect(kelasPage.kelas).toBe('3')
    expect(kelasPage.rondePertandinganList.flatMap((group) => group.pertandinganList).map((row) => row.id)).toEqual([
      12, 13, 14,
    ])
    const noVenues = getJadwalTandingPage({ id: 5, jumlah_gelanggang: 0 }, { kelas: null }, seed.handle.db)
    expect(noVenues.gelanggangMap).toEqual({})
  })
})

describe('mutations', () => {
  it('updateGelanggang accepts a non-negative integer only', () => {
    const seed = openGoldenSeed()
    expect(updateGelanggang(5, '3', seed.handle.db)).toBe(true)
    expect(findTournament(5, seed.handle.db)!.jumlah_gelanggang).toBe(3)
    expect(updateGelanggang(5, '', seed.handle.db)).toBe(false)
    expect(updateGelanggang(5, 'abc', seed.handle.db)).toBe(false)
    expect(findTournament(5, seed.handle.db)!.jumlah_gelanggang).toBe(3)
    seed.close()
  })

  it('updatePartai sets both fields and returns null for an unknown id', () => {
    const seed = openGoldenSeed()
    const updated = updatePartai(
      { id: 13, nomor_gelanggang: '2', nomor_partai: '9' },
      seed.handle.db,
    )!
    expect(updated.nomor_gelanggang).toBe(2)
    expect(updated.nomor_partai).toBe('9')
    expect(updatePartai({ id: 9999, nomor_gelanggang: '1', nomor_partai: '1' }, seed.handle.db)).toBeNull()
    expect(updatePartai({ id: null, nomor_gelanggang: '1', nomor_partai: '1' }, seed.handle.db)).toBeNull()
    seed.close()
  })

  it('resetGelanggang clears venues/status but keeps winners, scores and partai', () => {
    const seed = openGoldenSeed()
    resetGelanggang(5, seed.handle.db)
    expect(findTournament(5, seed.handle.db)!.jumlah_gelanggang).toBe(0)
    for (const row of listPertandingan({ tournamentId: 5 }, seed.handle.db)) {
      expect(row.nomor_gelanggang).toBeNull()
      expect(row.status).toBe('BELUM_DIMULAI')
    }
    const row12 = findPertandingan(12, seed.handle.db)!
    expect(row12.pemenang).toBe('MERAH')
    expect(row12.nomor_partai).toBe('1')
    expect(row12.alasan_kemenangan_label).toBe('Menang Teknk')
    seed.close()
  })
})

describe('bracket-info', () => {
  let seed: TempImport
  beforeAll(() => {
    seed = openGoldenSeed()
  })
  afterAll(() => seed.close())

  it('reproduces the legacy JSON layout for the seeded kelas 3 (including [[]])', () => {
    const info = getBracketInfo(3, seed.handle.db)
    expect(Object.keys(info)).toEqual([
      'kelas',
      'tournament',
      'undian',
      'pesertaUndian',
      'bagan',
      'teams',
      'bracketData',
    ])
    expect(info.kelas.nama).toBe('A Putra 1')
    expect(info.undian!.id).toBe(1)
    // Legacy `collectPesertaUndian` has no ORDER BY: insertion/rowid order.
    expect(info.pesertaUndian.map((peserta) => peserta.nomor_undian)).toEqual([3, 4, 2, 1])
    expect(info.bagan!.jumlahPeserta).toBe(4)
    expect(info.teams.length).toBe(2)
    expect(info.bracketData.teams).toEqual([
      ['Fikri Syahrul Atiyasari | Jawa Barat', 'Okky Muharia | Sulawesi Selatan'],
      ['Sutrisno Zakia | Aceh', 'Akbar Riahdita | DKI Jakarta'],
    ])
    // The stored round-1 pairs are (5,8),(6,7) while the re-run draw maps to
    // (8,5),(7,6): every exact lookup misses, so legacy returns an empty result
    // array — reproduced verbatim (lead-confirmed parity requirement).
    expect(info.bracketData.results).toEqual([[]])
  })

  it('kelas 5 follows the same legacy algorithm without the null-deref 500', () => {
    const info = getBracketInfo(5, seed.handle.db)
    expect(info.bagan!.jumlahPeserta).toBe(5)
    // Misaligned lookups shrink the first round, exactly like legacy (which
    // then crashed); the guard returns the partial payload instead of a 500.
    expect(info.bracketData.results).toEqual([
      [
        [null, null],
        [null, null],
      ],
      [[null, null]],
    ])
  })

  it('returns a template preview for a class without a draw', () => {
    const info = getBracketInfo(6, seed.handle.db)
    expect(info.undian).toBeNull()
    expect(info.pesertaUndian).toEqual([])
    expect(info.bagan).toBeNull()
    expect(info.teams).toEqual([])
    expect(info.bracketData).toEqual({ teams: [], results: [[]] })
  })

  it('throws a typed error for an unknown kelas', () => {
    expect(() => getBracketInfo(9999, seed.handle.db)).toThrow(ScheduleError)
  })
})

describe('get-nilai (tie-break helper)', () => {
  let seed: TempImport
  beforeAll(() => {
    seed = openGoldenSeed()
  })
  afterAll(() => seed.close())

  it('matches the legacy oracle for match 12 (only the empty judge ties 0-0)', () => {
    expect(getNilai(12, seed.handle.db)).toEqual({
      juri_seri: [
        { nomor_juri: 5, nilai_merah: 0, nilai_biru: 0, hukuman_merah: 0, hukuman_biru: 0 },
      ],
    })
  })

  it('matches the legacy oracle for match 14 (four tied judges, including 0-0)', () => {
    expect(getNilai(14, seed.handle.db)).toEqual({
      juri_seri: [
        { nomor_juri: 2, nilai_merah: 9, nilai_biru: 9, hukuman_merah: -10, hukuman_biru: -5 },
        { nomor_juri: 3, nilai_merah: 0, nilai_biru: 0, hukuman_merah: 0, hukuman_biru: 0 },
        { nomor_juri: 4, nilai_merah: 0, nilai_biru: 0, hukuman_merah: 0, hukuman_biru: 0 },
        { nomor_juri: 5, nilai_merah: 0, nilai_biru: 0, hukuman_merah: 0, hukuman_biru: 0 },
      ],
    })
  })

  it('answers an unstarted match with 0-0 ties instead of legacy 500', () => {
    expect(getNilai(21, seed.handle.db)).toEqual({
      juri_seri: [1, 2, 3, 4, 5].map((nomor) => ({
        nomor_juri: nomor,
        nilai_merah: 0,
        nilai_biru: 0,
        hukuman_merah: 0,
        hukuman_biru: 0,
      })),
    })
    expect(() => getNilai(9999, seed.handle.db)).toThrow(ScheduleError)
  })
})

describe('DOCX jadwal prints', () => {
  let seed: TempImport
  beforeAll(() => {
    seed = openGoldenSeed()
  })
  afterAll(() => seed.close())

  it('sorts like the four legacy _.sortBy passes (last one primary)', () => {
    const rows = [
      toJadwalRow(getPertandinganList({}, 5, true, seed.handle.db).find((row) => row.id === 18)!),
      toJadwalRow(getPertandinganList({}, 5, true, seed.handle.db).find((row) => row.id === 14)!),
      toJadwalRow(getPertandinganList({}, 5, true, seed.handle.db).find((row) => row.id === 13)!),
    ]
    // kelas_id primary: kelas 3 rows first; within kelas 3 partai is compared as
    // a string so "10" sorts before "2" (legacy quirk).
    expect(sortJadwalRows(rows).map((row) => row.nomor_partai)).toEqual(['10', '2', '4'])
    expect(sortJadwalRows(rows).map((row) => row.kelas_id)).toEqual([3, 3, 5])
  })

  it('renders the all-venues print with only numbered+assigned matches', async () => {
    const result = await buildCetakSemuaJadwal({ kelas: null }, 5, {
      nowMs: 1622012345678,
      database: seed.handle.db,
    })
    expect(result.filename).toBe('jadwal-tanding-1622012345678.docx')
    const text = await documentText(result.buffer)
    expect(text).toContain('Okky Muharia')
    expect(text).toContain('Akbar Riahdita')
    expect(text).toContain('Sutrisno Zakia')
    expect(text).toContain('Abdullah Hosea')
    expect(text).toContain('A Putra 1')
    expect(text).toContain('B Putra')
    // Match #16 has a partai but no gelanggang -> dropped from the print.
    expect(text).not.toContain('Ferhat Gibran')
  })

  it('renders the per-venue print with the legacy spaced filename', async () => {
    const result = await buildCetakJadwalGelanggang({ kelas: null, nomor_gelanggang: '1' }, 5, {
      nowMs: 1622012345678,
      database: seed.handle.db,
    })
    expect(result.filename).toBe('jadwal-tanding-gelanggang -1-1622012345678.docx')
    const text = await documentText(result.buffer)
    expect(text).toContain('GELANGGANG 1')
    expect(text).toContain('Okky Muharia')
  })
})
