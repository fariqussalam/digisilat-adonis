/**
 * Repository API tests — the contract other phases depend on.
 * Runs against its own imported temp DB.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../src/db/client'
import {
  activateTournament,
  addSeniPenilaian,
  addTandingPenilaian,
  createKelas,
  createPertandingan,
  createTournament,
  deleteLastTandingPenilaian,
  deleteTournament,
  findActiveTournament,
  findKontingen,
  findPertandingan,
  findPesilatWithRelations,
  findRootPertandingan,
  getLegacyRef,
  getSetting,
  getSettingJson,
  kontingenForPayload,
  listPertandingan,
  listTandingPenilaian,
  listTournaments,
  pesertaPertandingan,
  pertandinganStatus,
  replacePesertaUndian,
  setPertandinganWinner,
  setScoringRound,
  setSetting,
  setSeniInitialised,
  setSeniKemantapan,
  updateTournament,
  publishSeniScore,
} from '../../src/db/repos'
import { seniPayload } from '../../src/domain/payloads/seni'
import { importSeedIntoTemp, type TempImport } from './helpers'

let imported: TempImport
let handle: DatabaseHandle

beforeAll(() => {
  imported = importSeedIntoTemp()
  handle = openDatabase(imported.dbFile)
})

afterAll(() => {
  handle.client.close()
  imported.close()
})

describe('repos — tournaments', () => {
  it('finds the single active tournament and lists all three', () => {
    expect(findActiveTournament(handle.db)?.id).toBe(5)
    expect(listTournaments(handle.db).map((row) => row.id)).toEqual([5, 6, 10])
  })

  it('activates exactly one tournament atomically', () => {
    activateTournament(6, handle.db)
    expect(findActiveTournament(handle.db)?.id).toBe(6)
    expect(
      handle.client.query('SELECT count(*) AS n FROM tournament WHERE is_active = 1').get(),
    ).toEqual({ n: 1 })
    activateTournament(5, handle.db)
    expect(findActiveTournament(handle.db)?.id).toBe(5)
  })

  it('cascades child rows on tournament delete', () => {
    const created = createTournament({ nama: 'Cascade Test' }, handle.db)
    expect(created.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    const kelasRow = createKelas({ tournament_id: created.id, nama: 'Kelas X' }, handle.db)
    expect(deleteTournament(created.id, handle.db)).toBe(true)
    expect(findPertandingan(999, handle.db)).toBeUndefined()
    expect(
      handle.client.query('SELECT id FROM kelas WHERE id = ?').get(kelasRow.id),
    ).toBeNull()
    expect(handle.client.query('PRAGMA foreign_key_check').all()).toEqual([])
  })

  it('updates tournament fields and stamps updated_at', () => {
    const updated = updateTournament(6, { tempat: 'Bandung' }, handle.db)
    expect(updated?.tempat).toBe('Bandung')
    expect(updated?.updated_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    updateTournament(6, { tempat: 'Makassar, Sulawesi Selatan' }, handle.db)
  })

  it('enforces unique (tournament_id, nama) on masters', () => {
    const created = createTournament({ nama: 'Unique Test' }, handle.db)
    createKelas({ tournament_id: created.id, nama: 'A' }, handle.db)
    expect(() => createKelas({ tournament_id: created.id, nama: 'A' }, handle.db)).toThrow()
    deleteTournament(created.id, handle.db)
  })
})

describe('repos — peserta / relationships', () => {
  it('builds the legacy pesilat snapshot with full kelas + kontingen rows', () => {
    const pesilat = findPesilatWithRelations(6, handle.db)
    expect(pesilat?.nama).toBe('Akbar Riahdita')
    expect(pesilat?.kelas).toMatchObject({ id: 3, nama: 'A Putra 1', tournament_id: 5 })
    expect(pesilat?.kontingen).toMatchObject({ id: 12, nama: 'DKI Jakarta', tournament_id: 5 })
  })

  it('restores the legacy tournament_id embedded in captured payloads', () => {
    expect(findKontingen(5, handle.db)?.tournament_id).toBeNull()
    expect(getLegacyRef('kontingen', 5, 'tournament_id', handle.db)).toBe(3)
    expect(kontingenForPayload(5, handle.db)).toMatchObject({ id: 5, nama: 'Sulawesi Selatan', tournament_id: 3 })
  })

  it('resolves bracket participants recursively like findRootPertandingan', () => {
    expect(findRootPertandingan(14, handle.db)).toMatchObject({ id: 5, nama: 'Okky Muharia' })
    expect(findRootPertandingan(20, handle.db)).toMatchObject({ id: 13, nama: 'Abdullah Hosea' })
    expect(findRootPertandingan(17, handle.db)).toEqual({ isBye: true })
    expect(findRootPertandingan(21, handle.db)).toBeNull()
    const match17 = findPertandingan(17, handle.db)!
    expect(pesertaPertandingan(match17, handle.db)).toEqual({ merah: null, biru: null })
    const match15 = findPertandingan(15, handle.db)!
    const merah15 = pesertaPertandingan(match15, handle.db).merah
expect(merah15 && 'id' in merah15 ? merah15.id : null).toBe(11)
    expect(pesertaPertandingan(match15, handle.db).biru).toBeNull()
  })
})

describe('repos — draws', () => {
  it('replaces a draw atomically and keeps nomor_undian unique', () => {
    const rows = replacePesertaUndian(
      1,
      [
        { pesilat_id: 8, nomor_undian: 1 },
        { pesilat_id: 5, nomor_undian: 2 },
        { pesilat_id: 7, nomor_undian: 3 },
        { pesilat_id: 6, nomor_undian: 4 },
      ],
      handle.db,
    )
    expect(rows).toHaveLength(4)
    expect(
      handle.client.query('SELECT pesilat_id, nomor_undian FROM peserta_undian WHERE undian_id = 1 ORDER BY nomor_undian').all(),
    ).toEqual([
      { pesilat_id: 8, nomor_undian: 1 },
      { pesilat_id: 5, nomor_undian: 2 },
      { pesilat_id: 7, nomor_undian: 3 },
      { pesilat_id: 6, nomor_undian: 4 },
    ])
    expect(() =>
      replacePesertaUndian(1, [{ pesilat_id: 8, nomor_undian: 1 }, { pesilat_id: 5, nomor_undian: 1 }], handle.db),
    ).toThrow()
  })
})

describe('repos — tanding lifecycle + scores', () => {
  it('clamps the scoring round to 1..3 like kontrolRonde', () => {
    expect(setScoringRound(13, 9, handle.db)?.skor_ronde).toBe(3)
    expect(setScoringRound(13, 0, handle.db)?.skor_ronde).toBe(1)
    expect(setScoringRound(13, 2, handle.db)?.skor_ronde).toBe(2)
  })

  it('appends scores transactionally with monotonic posisi', () => {
    const before = listTandingPenilaian(16, 1, handle.db).length
    const inserted = addTandingPenilaian(
      { pertandingan_id: 16, juri_no: 1, sudut: 'biru', ronde: 2, indikator: '-', nilai: -2, nilaiString: -2 },
      handle.db,
    )
    expect(inserted.posisi).toBe(before)
    expect(inserted.nilai_string).toBe('-2')
    const rows = listTandingPenilaian(16, 1, handle.db)
    expect(rows.at(-1)?.id).toBe(inserted.id)

    const removed = deleteLastTandingPenilaian(16, 1, 'biru', 2, handle.db)
    expect(removed?.id).toBe(inserted.id)
    expect(listTandingPenilaian(16, 1, handle.db)).toHaveLength(before)
  })

  it('records the winner with canonical reason + raw label + SELESAI status', () => {
    const updated = setPertandinganWinner(
      13,
      {
        pemenang: 'MERAH',
        alasan_kemenangan: 'MENANG_TEKNIK',
        alasan_kemenangan_label: 'Menang Teknik',
        skor_merah: 5,
        skor_biru: 3,
      },
      handle.db,
    )
    expect(updated).toMatchObject({
      pemenang: 'MERAH',
      alasan_kemenangan: 'MENANG_TEKNIK',
      alasan_kemenangan_label: 'Menang Teknik',
      skor_merah: 5,
      skor_biru: 3,
      status: 'SELESAI',
    })
  })

  it('creates bracket matches with unique partai slots', () => {
    const match = createPertandingan(
      { tournament_id: 5, kelas_id: 3, jenis: 'KUALIFIKASI', ronde: 1, nomor_partai: '99' },
      handle.db,
    )
    expect(match.status).toBe('BELUM_DIMULAI')
    expect(() =>
      createPertandingan({ tournament_id: 5, kelas_id: 3, jenis: 'KUALIFIKASI', ronde: 1, nomor_partai: '99' }, handle.db),
    ).toThrow()
    expect(
      listPertandingan({ tournamentId: 5, kelasId: 3 }, handle.db).some((row) => row.id === match.id),
    ).toBe(true)
  })

  it('maps legacy status dictionaries with a safe fallback', () => {
    expect(pertandinganStatus('BERJALAN')).toEqual({ name: 'BERJALAN', value: 'Sedang Berjalan' })
    expect(pertandinganStatus('SEMENTARA_BERJALAN')).toEqual({ name: 'BELUM_DIMULAI', value: 'Belum Dimulai' })
  })
})

describe('repos — seni scores + publish', () => {
  it('initialises, scores and publishes the legacy skor_akhir detail', () => {
    setSeniInitialised(4, true, handle.db)
    setSeniKemantapan(4, 1, 55, handle.db)
    addSeniPenilaian({ pertandingan_seni_id: 4, juri_no: 1, kind: 'pengurangan', component: '1', value: -1 }, handle.db)

    const payload = seniPayload(4, handle.db)
    expect(payload?.dewanJuri).toBeDefined()

    const published = publishSeniScore(4, { totalNilai: 456, detail: { totalNilai: 456 } }, handle.db)
    expect(published?.skor_akhir).toBe(456)
    expect(published?.skor_akhir_detail).toBe('{"totalNilai":456}')
    expect(published?.tanggal_pertandingan).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    expect(seniPayload(4, handle.db)?.skor_akhir as unknown).toEqual({ totalNilai: 456 })
  })
})

describe('repos — settings', () => {
  it('reads the legacy templates and upserts settings by type', () => {
    const bagan = getSettingJson<{ brackets: Record<string, unknown> }>('TEMPLATE_BAGAN', handle.db)
    expect(Object.keys(bagan!.brackets)).toHaveLength(18) // seeded keys "2".."19"
    expect(getSetting('TEMPLATE_TANDING', handle.db)?.length).toBe(1146)

    setSetting('CUSTOM', '{"ok":true}', handle.db)
    expect(getSettingJson('CUSTOM', handle.db)).toEqual({ ok: true })
    setSetting('CUSTOM', '{"ok":false}', handle.db)
    expect(getSettingJson('CUSTOM', handle.db)).toEqual({ ok: false })
  })
})
