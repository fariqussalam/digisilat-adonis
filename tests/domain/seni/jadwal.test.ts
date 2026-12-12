/**
 * Seni pool scheduling tests (P5) — schedule row shaping, jadwal/seni locals,
 * the four schedule mutations, transactional generation and the DOCX DTO order.
 *
 * The frozen `/pertandingan/jadwal/seni` and `/seni/pool/1` fixtures are checked
 * at the HTTP layer by `scripts/verify.sh`; these tests pin the domain data they
 * render and the mutation contracts underneath.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../../src/db/client'
import {
  deletePertandinganSeni,
  findPertandinganSeni,
  findTournament,
  listPertandinganSeni,
  updatePertandinganSeni,
  updateTournament,
} from '../../../src/db/repos'
import {
  SENI_HALAMAN_LIST,
  SENI_HALAMAN_NAMES,
  buildJadwalSeniLocals,
  buildSeniPrintList,
  generateJadwalSeni,
  getSeniPageData,
  getSeniPoolData,
  getSeniScheduleRows,
  groupSeniPoolRows,
  mapSeniPrintRow,
  mulaiPertandinganSeni,
  resetNomorPenampil,
  resetPool,
  sortSeniPrintRows,
  updatePartaiSeni,
  updatePool,
} from '../../../src/domain/jadwal-seni'
import { composeLivePayload } from '../../../src/domain/seni-live'
import { renderDocx } from '../../../src/exports/docx'
import { importSeedIntoTemp, type TempImport } from '../../db/helpers'

let imported: TempImport
let handle: DatabaseHandle

beforeEach(() => {
  imported = importSeedIntoTemp()
  handle = openDatabase(imported.dbFile)
  handle.client.exec(`UPDATE pertandingan_seni SET nomor_penampil='1'; UPDATE pertandingan_seni SET nomor_pool=2 WHERE id=4; UPDATE pertandingan_seni SET status='BERJALAN' WHERE id=5;`)
})

afterEach(() => {
  handle.client.close()
  imported.close()
})

/** `/pertandingan/jadwal/seni` locals on the seeded tournament (audit 04 §9.1). */
describe('jadwal/seni locals (frozen fixture /pertandingan/jadwal/seni)', () => {
  it('returns rows in SQLite rowid order and groups the pools', () => {
    const locals = buildJadwalSeniLocals(5, undefined, handle.db)
    expect(locals.kategoriList.map((kategori) => kategori.id)).toEqual([4, 5, 6, 7, 8, 9])
    expect(locals.pertandinganList.map((row) => row.id)).toEqual([4, 5, 6])
    expect(locals.pertandinganList.map((row) => row.status.value)).toEqual([
      'Belum Dimulai',
      'Sedang Berjalan',
      'Belum Dimulai',
    ])
    expect(locals.kategori).toBeUndefined()
    expect(Object.keys(locals.poolMap)).toEqual(['1', '2'])
    expect(locals.poolMap[1]!.map((row) => row.id)).toEqual([5, 6])
    expect(locals.poolMap[2]!.map((row) => row.id)).toEqual([4])
  })

  it('filters by kategori exactly like `getPertandinganSeniList`', () => {
    const all = buildJadwalSeniLocals(5, 'all', handle.db)
    expect(all.pertandinganList.map((row) => row.id)).toEqual([4, 5, 6])
    const empty = buildJadwalSeniLocals(5, '', handle.db)
    expect(empty.pertandinganList.map((row) => row.id)).toEqual([4, 5, 6])
    const tunggalPutri = buildJadwalSeniLocals(5, '6', handle.db)
    expect(tunggalPutri.pertandinganList.map((row) => row.id)).toEqual([5])
    expect(tunggalPutri.kategori).toBe('6')
  })

  it('leaves poolMap empty when jumlah_pool is 0 / NULL', () => {
    updateTournament(5, { jumlah_pool: 0 }, handle.db)
    expect(buildJadwalSeniLocals(5, undefined, handle.db).poolMap).toEqual({})
    updateTournament(5, { jumlah_pool: null }, handle.db)
    expect(buildJadwalSeniLocals(5, undefined, handle.db).poolMap).toEqual({})
  })
})

describe('/seni/pool/:nomor_pool data', () => {
  it('lists the pool and finds the BERJALAN match', () => {
    const data = getSeniPoolData('1', 5, handle.db)
    expect(data.pertandinganList.map((row) => row.id)).toEqual([5, 6])
    expect(data.pertandinganAktif?.id).toBe(5)
    expect(getSeniPoolData('2', 5, handle.db).pertandinganAktif).toBeNull()
    // Non-numeric pool => no rows (legacy SQL affinity comparison).
    expect(getSeniPoolData('abc', 5, handle.db).pertandinganList).toEqual([])
  })

  it('resolves the page family from the DB category (not the URL)', () => {
    expect(getSeniPageData('1', 5, handle.db)).toMatchObject({ tipe: 'regu' })
    expect(getSeniPageData('1', 5, handle.db)?.pertandingan.id).toBe(5)
    // Pool 2 has a BELUM_DIMULAI match only: legacy rendered 500, rewrite 404s.
    expect(getSeniPageData('2', 5, handle.db)).toBeNull()
    expect(getSeniPageData('9', 5, handle.db)).toBeNull()
  })

  it('keeps the published match reachable after publish marks it SELESAI', async () => {
    // Match 6 is BELUM_DIMULAI; start it, then mark it SELESAI via the repo.
    mulaiPertandinganSeni({ id: 6, nomor_pool: '1' }, 5, handle.db)
    updatePertandinganSeni(6, { status: 'SELESAI', tanggal_pertandingan: '2026-12-10 20:00:00' }, handle.db)
    const page = getSeniPageData('1', 5, handle.db)
    expect(page?.pertandingan.id).toBe(6)
    expect(page?.tipe).toBe('ganda')
  })
})

describe('schedule mutations', () => {
  it('updatePool stores a positive integer and ignores empty/garbage', () => {
    expect(updatePool(5, '4', handle.db)).toBe(true)
    expect(findTournament(5, handle.db)?.jumlah_pool).toBe(4)
    expect(updatePool(5, null, handle.db)).toBe(false)
    expect(updatePool(5, '', handle.db)).toBe(false)
    expect(updatePool(5, 'abc', handle.db)).toBe(false)
    expect(updatePool(5, 0, handle.db)).toBe(false)
    expect(findTournament(5, handle.db)?.jumlah_pool).toBe(4)
  })

  it('updatePartaiSeni assigns pool/performer and allows duplicate performer numbers', () => {
    expect(updatePartaiSeni({ id: 4, nomor_pool: '1', nomor_penampil: '2' }, handle.db)).toBe(true)
    expect(findPertandinganSeni(4, handle.db)).toMatchObject({ nomor_pool: 1, nomor_penampil: '2' })
    // The seeded DB already has two "1" performers; keep that parity.
    expect(updatePartaiSeni({ id: 5, nomor_pool: '1', nomor_penampil: '1' }, handle.db)).toBe(true)
    expect(updatePartaiSeni({ id: 9999, nomor_pool: '1', nomor_penampil: '1' }, handle.db)).toBe(false)
  })

  it('resetPool clears pool config + assignments but not performers/status (legacy B7)', () => {
    resetPool(5, handle.db)
    expect(findTournament(5, handle.db)?.jumlah_pool).toBe(0)
    expect(listPertandinganSeni({ tournamentId: 5 }, handle.db).every((row) => row.nomor_pool === null)).toBe(true)
    expect(findPertandinganSeni(5, handle.db)).toMatchObject({
      nomor_penampil: '1',
      status: 'BERJALAN',
      skor_akhir: null,
    })
  })

  it('resetNomorPenampil clears only performer numbers', () => {
    resetNomorPenampil(5, handle.db)
    expect(listPertandinganSeni({ tournamentId: 5 }, handle.db).every((row) => row.nomor_penampil === null)).toBe(true)
    expect(findTournament(5, handle.db)?.jumlah_pool).toBe(2)
  })
})

describe('generate-jadwal-seni (legacy pool algorithm, transactional + idempotent)', () => {
  function resetSeedGeneration(): void {
    for (const row of listPertandinganSeni({ tournamentId: 5 }, handle.db)) {
      deletePertandinganSeni(row.id, handle.db)
    }
    updateTournament(5, { jadwal_seni_generated: 0 }, handle.db)
  }

  it('creates one BELUM_DIMULAI match per drawn peserta with nomor_penampil from the draw', () => {
    resetSeedGeneration()
    const result = generateJadwalSeni(5, handle.db)
    expect(result).toMatchObject({ status: 'generated', inserted: 3 })
    expect(findTournament(5, handle.db)?.jadwal_seni_generated).toBe(1)

    const rows = getSeniScheduleRows(5, {}, handle.db)
    expect(rows.map((row) => row.kategori_id).sort()).toEqual([4, 5, 6])
    expect(rows.every((row) => row.status.name === 'BELUM_DIMULAI')).toBe(true)
    expect(rows.every((row) => row.nomor_pool === null)).toBe(true)
    expect(rows.every((row) => row.nomor_penampil === '1')).toBe(true)
    expect(rows.every((row) => row.peserta_undian_id !== null)).toBe(true)
  })

  it('is idempotent: a retry after a partial/flagless state never duplicates a slot', () => {
    resetSeedGeneration()
    expect(generateJadwalSeni(5, handle.db).inserted).toBe(3)
    // Simulate a legacy half-finished generation: rows exist but the flag is off.
    updateTournament(5, { jadwal_seni_generated: 0 }, handle.db)
    const retry = generateJadwalSeni(5, handle.db)
    expect(retry).toMatchObject({ status: 'generated', inserted: 0 })
    expect(listPertandinganSeni({ tournamentId: 5 }, handle.db)).toHaveLength(3)
    expect(findTournament(5, handle.db)?.jadwal_seni_generated).toBe(1)
  })

  it('redirects-facing guard: an already generated tournament is a no-op', () => {
    expect(generateJadwalSeni(5, handle.db)).toMatchObject({ status: 'already-generated', inserted: 0 })
    expect(listPertandinganSeni({ tournamentId: 5 }, handle.db)).toHaveLength(3)
  })
})

describe('mulai-pertandingan (start / stop / lazy init)', () => {
  it('starting a pool resets the other pool rows and initialises the target', () => {
    expect(mulaiPertandinganSeni({ id: 6, nomor_pool: '1', status: null }, 5, handle.db)).toBe(true)
    expect(findPertandinganSeni(5, handle.db)?.status).toBe('BELUM_DIMULAI')
    const started = findPertandinganSeni(6, handle.db)!
    expect(started.status).toBe('BERJALAN')
    expect(started.is_initialised).toBe(1)
    // Match 4 is in pool 2, untouched.
    expect(findPertandinganSeni(4, handle.db)?.status).toBe('BELUM_DIMULAI')
    const payload = composeLivePayload(6, handle.db)
    expect(payload?.dewanJuri).toBeDefined()
    // Ganda init has no jurus list but the seven zero penalty counters.
    expect(payload?.dewanJuri?.['1']).toMatchObject({
      nilaiHukuman: { 'keluar-garis': 0, 'senjata-jatuh': 0, 'w-10': 0 },
      nilaiSerangBela: 0,
    })
  })

  it('stopping initialises the seeded "{}" row that legacy could never initialise', () => {
    expect(findPertandinganSeni(5, handle.db)?.is_initialised).toBe(0)
    expect(mulaiPertandinganSeni({ id: 5, nomor_pool: '1', status: 'BELUM_DIMULAI' }, 5, handle.db)).toBe(true)
    expect(findPertandinganSeni(5, handle.db)).toMatchObject({ status: 'BELUM_DIMULAI', is_initialised: 1 })
    expect(composeLivePayload(5, handle.db)?.dewanJuri).toBeDefined()
  })

  it('start with an empty pool param falls back to the target row\'s pool', () => {
    // The frozen jadwal page always renders data-nomor-pool="" (template quirk),
    // so starting match 6 must still reset its own pool-1 sibling (match 5).
    expect(findPertandinganSeni(5, handle.db)?.status).toBe('BERJALAN')
    expect(mulaiPertandinganSeni({ id: 6, nomor_pool: '', status: null }, 5, handle.db)).toBe(true)
    expect(findPertandinganSeni(5, handle.db)?.status).toBe('BELUM_DIMULAI')
    expect(findPertandinganSeni(6, handle.db)?.status).toBe('BERJALAN')
    // Match 4 is in pool 2 and untouched.
    expect(findPertandinganSeni(4, handle.db)?.status).toBe('BELUM_DIMULAI')
  })

  it('a start without any pool param only resets the target pool', () => {
    expect(mulaiPertandinganSeni({ id: 6, nomor_pool: null, status: null }, 5, handle.db)).toBe(true)
    expect(findPertandinganSeni(5, handle.db)?.status).toBe('BELUM_DIMULAI')
    expect(findPertandinganSeni(6, handle.db)?.status).toBe('BERJALAN')
  })
})

describe('prints (cetak-jadwal pool/all-pool, lihat-jadwal)', () => {
  it('sorts by kategori_id then the string performer number', () => {
    const rows = [
      { id: 10, kategori: 'A', kontingen: 'X', nomor_penampil: '10', pesilat: 'a', kategori_id: 1 },
      { id: 2, kategori: 'A', kontingen: 'X', nomor_penampil: '2', pesilat: 'b', kategori_id: 1 },
      { id: 1, kategori: 'B', kontingen: 'Y', nomor_penampil: '1', pesilat: 'c', kategori_id: 2 },
    ]
    expect(sortSeniPrintRows(rows).map((row) => row.id)).toEqual([10, 2, 1])
  })

  it('orders the all-pool print by category, then numeric pool, then performer', () => {
    const rows = [
      { id: 3, kategori: 'A', kontingen: 'X', nomor_penampil: '1', pesilat: 'a', kategori_id: 1, nomor_pool: 2 },
      { id: 2, kategori: 'A', kontingen: 'X', nomor_penampil: '9', pesilat: 'b', kategori_id: 1, nomor_pool: 1 },
      { id: 1, kategori: 'A', kontingen: 'X', nomor_penampil: '2', pesilat: 'c', kategori_id: 1, nomor_pool: 1 },
    ]
    expect(sortSeniPrintRows(rows, true).map((row) => row.id)).toEqual([1, 2, 3])
  })

  it('maps seeded rows with the legacy DTO field names and groups pools', () => {
    const print = buildSeniPrintList(5, { includePool: true, nomorPool: 'not_null' }, handle.db)
    expect(print.map((row) => row.id)).toEqual([4, 6, 5]) // kategori 4, 5, 7
    expect(print[0]).toMatchObject({ kategori: 'TUNGGAL 4', kontingen: 'kontingen 4', pesilat: 'Seni 4' })

    const pools = groupSeniPoolRows(print)
    expect(pools.map((pool) => pool.nomor_pool)).toEqual(['1', '2'])
    expect(pools.map((pool) => pool.idx)).toEqual([1, 2])
    expect(pools[0]!.pertandinganList.map((row) => row.id)).toEqual([6, 5])
  })

  it('single-pool print excludes NULL pools and keeps the legacy sort', () => {
    updatePertandinganSeni(4, { nomor_pool: null }, handle.db)
    const rows = buildSeniPrintList(5, { nomorPool: '1' }, handle.db)
    expect(rows.map((row) => row.id)).toEqual([6, 5])
    const all = buildSeniPrintList(5, { nomorPool: 'not_null', includePool: true }, handle.db)
    expect(all.map((row) => row.id)).toEqual([6, 5])
  })

  it('renders a real DOCX for both print shapes', async () => {
    const poolRows = buildSeniPrintList(5, { nomorPool: '1' }, handle.db)
    const single = await renderDocx('template-pool-list.docx', { nomor_pool: '1', pertandinganList: poolRows })
    expect(single.subarray(0, 2).toString('utf8')).toBe('PK')
    expect(single.length).toBeGreaterThan(1000)

    const allRows = buildSeniPrintList(5, { nomorPool: 'not_null', includePool: true }, handle.db)
    const all = await renderDocx('template-pool-list.docx', { pool: groupSeniPoolRows(allRows) })
    expect(all.subarray(0, 2).toString('utf8')).toBe('PK')
    expect(all.length).toBeGreaterThan(1000)
  })

  it('exposes the four frozen screen names for the whitelist', () => {
    expect(SENI_HALAMAN_LIST.map((entry) => entry.name)).toEqual(['DEWAN', 'DISPLAY', 'JURI', 'TIMER'])
    expect(SENI_HALAMAN_NAMES).toEqual(new Set(['dewan', 'display', 'juri', 'timer']))
  })

  it('planSeniPrintRow/1 keeps the legacy undefined kontingen rendering harmless', () => {
    const row = getSeniScheduleRows(5, {}, handle.db)[0]!
    expect(mapSeniPrintRow(row)).toMatchObject({ kategori_id: 4 })
  })
})
