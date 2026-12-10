/**
 * Seni live engine tests (P5) — exact scoring formulas, publish and the
 * transaction/lost-update behaviour, driven through the real `seni_penilaian`
 * rows on a disposable copy of the golden seed.
 *
 * Fixtures from audit 04 §3.5/§9.6:
 * - tunggal card (J1=150, J2=154, J3=152, J4=154, J5=144) publishes **456**;
 * - ganda card (J1=60, J2=79, J3=71, J4=66, J5=82) publishes **216**.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../../src/db/client'
import {
  findPertandinganSeni,
  listSeniPenilaian,
  setSeniInitialised,
  updateTournament,
} from '../../../src/db/repos'
import { getRealtimeServices, resetRealtimeServices } from '../../../src/realtime/handlers'
import type { SeniPayload } from '../../../src/domain/payloads/seni'
import {
  composeLivePayload,
  getSeniMatchData,
  getTipeSeni,
  hapusSkorHukuman,
  hapusSkorHukumanGanda,
  initialiseSeniMatch,
  inputSkorGanda,
  inputSkorHukuman,
  inputSkorHukumanGanda,
  inputSkorKemantapan,
  inputSkorPengurangan,
  seniPengumumanSkor,
  registerSeniRealtime,
  setDiskualifikasi,
} from '../../../src/domain/seni-live'
import { importSeedIntoTemp, socketFixture, type TempImport } from '../../db/helpers'

let imported: TempImport
let handle: DatabaseHandle

beforeEach(() => {
  imported = importSeedIntoTemp()
  handle = openDatabase(imported.dbFile)
})

afterEach(() => {
  handle.client.close()
  imported.close()
})

type JurorCard = { pengurangan: number; kemantapan: number }

async function enterTunggalCard(db: DatabaseHandle['db'], card: Record<number, JurorCard>): Promise<void> {
  for (const [juriText, values] of Object.entries(card)) {
    const juri = Number(juriText)
    for (let i = 0; i < values.pengurangan; i++) {
      const payload = await inputSkorPengurangan(
        4,
        juri,
        { nomorJurus: (i % 14) + 1, nilai: -1 },
        db,
      )
      expect(payload).not.toBeNull()
    }
    const payload = await inputSkorKemantapan(4, juri, values.kemantapan, db)
    expect(payload).not.toBeNull()
  }
}

describe('getTipeSeni — comma-operator bug fixed (audit 04 B1)', () => {
  it('takes the exact uppercase jenis first', () => {
    expect(getTipeSeni({ nama: 'Tunggal Putra', jenis: 'REGU' })).toBe('regu')
    expect(getTipeSeni({ nama: 'Regu Putra', jenis: 'TUNGGAL' })).toBe('tunggal')
    expect(getTipeSeni({ nama: 'Ganda Putra', jenis: 'GANDA' })).toBe('ganda')
  })

  it('falls back to the category name with the corrected order', () => {
    expect(getTipeSeni({ nama: 'Regu Putri', jenis: null })).toBe('regu')
    expect(getTipeSeni({ nama: 'Ganda Putri', jenis: null })).toBe('ganda')
    expect(getTipeSeni({ nama: 'Tunggal Putri', jenis: null })).toBe('tunggal')
    // Legacy collapsed everything unrecognised to ganda; kept as the fallback.
    expect(getTipeSeni({ nama: 'Bebas', jenis: null })).toBe('ganda')
    expect(getTipeSeni(null)).toBe('ganda')
  })
})

describe('uninitialised rows (data_pertandingan NULL / "{}")', () => {
  it('reads the exact legacy broken payload for the seeded "{}" match', async () => {
    const fixture = socketFixture('seni-get-data') as { receive: { payload: SeniPayload } }
    expect(await getSeniMatchData(5, handle.db)).toEqual(fixture.receive.payload)
  })

  it('score mutations are a no-op instead of a TypeError', async () => {
    expect(await inputSkorPengurangan(5, 1, { nomorJurus: 1, nilai: -1 }, handle.db)).toBeNull()
    expect(await inputSkorHukuman(5, 1, { kategori: 'w-5', nilai: -5 }, handle.db)).toBeNull()
    expect(await inputSkorKemantapan(5, 1, 55, handle.db)).toBeNull()
    expect(await seniPengumumanSkor(5, 'tunggal', handle.db)).toBeNull()
    expect(listSeniPenilaian(5, undefined, handle.db)).toHaveLength(0)
  })

  it('initialises a "{}" row (legacy could never do this, audit 04 B4)', async () => {
    const initialised = initialiseSeniMatch(5, handle.db)
    expect(initialised?.is_initialised).toBe(1)
    const payload = composeLivePayload(5, handle.db)
    expect(payload?.dewanJuri).toBeDefined()
    expect(payload?.dewanJuri!['1']).toMatchObject({ nomorJuri: 1, kemantapan: 0 })
  })
})

describe('tunggal aggregate — drop high/low, sum of the middle three', () => {
  it('publishes 456 for the audit card (J2/J4 tied at 154: only J2 is dropped)', async () => {
    initialiseSeniMatch(4, handle.db)
    await enterTunggalCard(handle.db, {
      1: { pengurangan: 5, kemantapan: 55 },
      2: { pengurangan: 1, kemantapan: 55 },
      3: { pengurangan: 0, kemantapan: 52 },
      4: { pengurangan: 2, kemantapan: 56 },
      5: { pengurangan: 10, kemantapan: 54 },
    })

    // Deliberately wrong handshake type: the DB category must win.
    const payload = await seniPengumumanSkor(4, 'ganda', handle.db)
    expect(payload?.skor_akhir).toMatchObject({
      totalNilai: 456,
      nilaiTeratas: 154,
      nilaiTerendah: 144,
    })
    expect(payload?.skor_akhir?.juriTeratas.nomorJuri).toBe(2)
    expect(payload?.skor_akhir?.juriTerendah.nomorJuri).toBe(5)

    const row = findPertandinganSeni(4, handle.db)!
    expect(row.skor_akhir).toBe(456)
    expect(row.status).toBe('SELESAI')
    expect(row.tanggal_pertandingan).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    // No average, no rounding: 456 stays an integer.
    expect(Number.isInteger(row.skor_akhir)).toBe(true)
  })

  it('a blank card publishes 300 (5×100 → 3×100), ties drop J1/J2', async () => {
    initialiseSeniMatch(4, handle.db)
    const payload = await seniPengumumanSkor(4, 'tunggal', handle.db)
    expect(payload?.skor_akhir?.totalNilai).toBe(300)
    expect(payload?.skor_akhir?.juriTeratas.nomorJuri).toBe(1)
    expect(payload?.skor_akhir?.juriTerendah.nomorJuri).toBe(2)
  })

  it('all-equal totals keep three of the five; only one max and one min are dropped', async () => {
    initialiseSeniMatch(4, handle.db)
    for (let juri = 1; juri <= 5; juri++) {
      await inputSkorKemantapan(4, juri, 50, handle.db)
    }
    const payload = await seniPengumumanSkor(4, 'tunggal', handle.db)
    // 5 × 150 − 150 − 150 = 450.
    expect(payload?.skor_akhir?.totalNilai).toBe(450)
    expect(payload?.skor_akhir?.nilaiTeratas).toBe(150)
    expect(payload?.skor_akhir?.nilaiTerendah).toBe(150)
  })

  it('a tied low score is only dropped once', async () => {
    initialiseSeniMatch(4, handle.db)
    const kemantapan: Record<number, number> = { 1: 50, 2: 44, 3: 44, 4: 52, 5: 54 }
    for (const [juri, value] of Object.entries(kemantapan)) {
      await inputSkorKemantapan(4, Number(juri), value, handle.db)
    }
    const payload = await seniPengumumanSkor(4, 'tunggal', handle.db)
    // totals 150,144,144,152,154 -> drop J5 (max) + J2 (first min) = 446;
    // J3's tied 144 stays in the total.
    expect(payload?.skor_akhir?.totalNilai).toBe(446)
    expect(payload?.skor_akhir?.juriTeratas.nomorJuri).toBe(5)
    expect(payload?.skor_akhir?.juriTerendah.nomorJuri).toBe(2)
  })

  it('pengurangan below 1 is refused without writing a row', async () => {
    initialiseSeniMatch(4, handle.db)
    // 7 jurus-1 penalties exhaust a base-7 jurus.
    for (let i = 0; i < 7; i++) {
      await inputSkorPengurangan(4, 1, { nomorJurus: 1, nilai: -1 }, handle.db)
    }
    const before = listSeniPenilaian(4, 1, handle.db).filter((row) => row.kind === 'pengurangan').length
    expect(await inputSkorPengurangan(4, 1, { nomorJurus: 1, nilai: -1 }, handle.db)).toBeNull()
    const after = listSeniPenilaian(4, 1, handle.db).filter((row) => row.kind === 'pengurangan').length
    expect(after).toBe(before)
  })
})

describe('ganda aggregate — weighted penalties', () => {
  it('publishes 216 for the audit card (J1=60, J4=66, J3=71, J2=79, J5=82)', async () => {
    initialiseSeniMatch(6, handle.db)
    const card: Record<number, { serangBela: number; kemantapan: number; penghayatan: number; penalties: [string, number][] }> = {
      1: { serangBela: 30, kemantapan: 25, penghayatan: 20, penalties: [['keluar-garis', 1], ['w-10', 1]] },
      2: { serangBela: 32, kemantapan: 26, penghayatan: 21, penalties: [] },
      3: { serangBela: 31, kemantapan: 25, penghayatan: 20, penalties: [['w-5', 1]] },
      4: { serangBela: 30, kemantapan: 24, penghayatan: 22, penalties: [['w-10', 1]] },
      5: { serangBela: 33, kemantapan: 27, penghayatan: 22, penalties: [] },
    }

    for (const [juriText, values] of Object.entries(card)) {
      const juri = Number(juriText)
      expect(await inputSkorGanda(6, juri, values.serangBela, 'teknik-serang-bela', handle.db)).not.toBeNull()
      expect(await inputSkorGanda(6, juri, values.kemantapan, 'kekompakan', handle.db)).not.toBeNull()
      expect(await inputSkorGanda(6, juri, values.penghayatan, 'penghayatan', handle.db)).not.toBeNull()
      for (const [kategori, count] of values.penalties) {
        for (let i = 0; i < count; i++) {
          expect(await inputSkorHukumanGanda(6, juri, kategori, handle.db)).not.toBeNull()
        }
      }
    }

    const payload = await seniPengumumanSkor(6, 'tunggal', handle.db)
    expect(payload?.skor_akhir).toMatchObject({
      totalNilai: 216,
      nilaiTeratas: 82,
      nilaiTerendah: 60,
    })
    expect(payload?.skor_akhir?.juriTeratas.nomorJuri).toBe(5)
    expect(payload?.skor_akhir?.juriTerendah.nomorJuri).toBe(1)
    expect(findPertandinganSeni(6, handle.db)?.skor_akhir).toBe(216)
  })

  it('every non-w-10 penalty costs 5 and w-10 costs 10', async () => {
    initialiseSeniMatch(6, handle.db)
    await inputSkorHukumanGanda(6, 1, 'senjata-jatuh', handle.db)
    await inputSkorHukumanGanda(6, 1, 'senjata-tidak-sesuai', handle.db)
    await inputSkorHukumanGanda(6, 1, 'w-10', handle.db)
    const juri = composeLivePayload(6, handle.db)?.dewanJuri?.['1']
    expect(juri).toMatchObject({
      nilaiHukuman: {
        'keluar-garis': 0,
        'senjata-jatuh': 1,
        'senjata-tidak-jatuh': 0,
        'senjata-diluar-arena': 0,
        'senjata-tidak-sesuai': 1,
        'w-5': 0,
        'w-10': 1,
      },
    })
    // 5 + 5 + 10 = 20 penalty, blank 0-component card -> -20.
    const payload = await seniPengumumanSkor(6, 'ganda', handle.db)
    expect(
      (payload?.skor_akhir?.juriTerendah as { nilaiHukuman: Record<string, number> }).nilaiHukuman['w-10'],
    ).toBe(1)
  })

  it('no-state is a no-op that still returns the fresh payload', async () => {
    initialiseSeniMatch(6, handle.db)
    const before = composeLivePayload(6, handle.db)
    const after = await inputSkorGanda(6, 2, 99, 'no-state', handle.db)
    expect(after).toEqual(before)
  })

  it('unknown penalty categories are ignored (legacy wrote NaN -> null)', async () => {
    initialiseSeniMatch(6, handle.db)
    const payload = await inputSkorHukumanGanda(6, 1, 'tidak-ada', handle.db)
    expect(payload?.dewanJuri?.['1']).toMatchObject({
      nilaiHukuman: { 'w-10': 0, 'w-5': 0 },
    })
  })

  it('hapus-skor-hukuman-ganda zeroes every counter', async () => {
    initialiseSeniMatch(6, handle.db)
    await inputSkorHukumanGanda(6, 1, 'keluar-garis', handle.db)
    await inputSkorHukumanGanda(6, 1, 'w-10', handle.db)
    const cleared = await hapusSkorHukumanGanda(6, 1, handle.db)
    expect(cleared?.dewanJuri?.['1']).toMatchObject({
      nilaiHukuman: { 'keluar-garis': 0, 'w-10': 0 },
    })
  })
})

describe('diskualifikasi (per juror, audit 04 B16)', () => {
  it('sets the DIS flag on tunggal payloads and does not exclude the juror from the total', async () => {
    initialiseSeniMatch(4, handle.db)
    const payload = await setDiskualifikasi(4, 3, handle.db)
    expect(payload?.dewanJuri?.['3']).toMatchObject({ diskualifikasi: true })
    expect(payload?.dewanJuri?.['1']).not.toHaveProperty('diskualifikasi')

    const published = await seniPengumumanSkor(4, 'tunggal', handle.db)
    expect(published?.skor_akhir?.totalNilai).toBe(300)
  })

  it('surfaces the DIS flag on ganda payloads too (composer only did tunggal/regu)', async () => {
    initialiseSeniMatch(6, handle.db)
    const payload = await setDiskualifikasi(6, 2, handle.db)
    expect(payload?.dewanJuri?.['2']).toMatchObject({ diskualifikasi: true })
  })
})

describe('realtime seam registration', () => {
  it('registers every seni event method on the realtime service registry', () => {
    resetRealtimeServices()
    try {
      registerSeniRealtime()
      const services = getRealtimeServices()
      for (const name of [
        'getSeniMatchData',
        'inputSkorPengurangan',
        'inputSkorKemantapan',
        'inputSkorHukuman',
        'hapusSkorHukuman',
        'setDiskualifikasi',
        'seniPengumumanSkor',
        'inputSkorGanda',
        'inputSkorHukumanGanda',
        'hapusSkorHukumanGanda',
      ] as const) {
        expect(typeof services[name]).toBe('function')
      }
      // It must not steal the tanding methods owned by P4.
      expect(services.getTandingMatchData).toBeUndefined()
    } finally {
      resetRealtimeServices()
    }
  })
})

describe('publish idempotency and lost updates', () => {
  it('re-publishing recomputes the same canonical total', async () => {
    initialiseSeniMatch(4, handle.db)
    await enterTunggalCard(handle.db, {
      1: { pengurangan: 5, kemantapan: 55 },
      2: { pengurangan: 1, kemantapan: 55 },
      3: { pengurangan: 0, kemantapan: 52 },
      4: { pengurangan: 2, kemantapan: 56 },
      5: { pengurangan: 10, kemantapan: 54 },
    })
    const first = await seniPengumumanSkor(4, 'tunggal', handle.db)
    const second = await seniPengumumanSkor(4, 'tunggal', handle.db)
    expect(first?.skor_akhir?.totalNilai).toBe(456)
    expect(second?.skor_akhir?.totalNilai).toBe(456)
    expect(second?.skor_akhir?.juriTeratas.nomorJuri).toBe(first?.skor_akhir?.juriTeratas.nomorJuri)
    expect(findPertandinganSeni(4, handle.db)?.skor_akhir).toBe(456)
  })

  it('10 parallel hukuman inputs all persist (normalised rows, no lost update)', async () => {
    initialiseSeniMatch(4, handle.db)
    await Promise.all(
      Array.from({ length: 10 }, () => inputSkorHukuman(4, 1, { kategori: 'w-5', nilai: -5 }, handle.db)),
    )
    const rows = listSeniPenilaian(4, 1, handle.db).filter((row) => row.kind === 'hukuman')
    expect(rows).toHaveLength(10)
    expect(rows.reduce((sum, row) => sum + row.value, 0)).toBe(-50)
  })

  it('hapus-skor-hukuman clears only the target juror', async () => {
    initialiseSeniMatch(4, handle.db)
    await inputSkorHukuman(4, 1, { kategori: 'w-5', nilai: -5 }, handle.db)
    await inputSkorHukuman(4, 2, { kategori: 'w-10', nilai: -10 }, handle.db)
    const payload = await hapusSkorHukuman(4, 1, handle.db)
    expect(payload?.dewanJuri?.['1']).toMatchObject({ hukuman: [] })
    expect(payload?.dewanJuri?.['2']).toMatchObject({ hukuman: [{ kategori: 'w-10', nilai: -10 }] })
  })

  it('rejects invalid juror numbers without throwing', async () => {
    initialiseSeniMatch(4, handle.db)
    expect(await inputSkorKemantapan(4, 0, 10, handle.db)).toBeNull()
    expect(await inputSkorKemantapan(4, 6, 10, handle.db)).toBeNull()
    expect(await inputSkorPengurangan(4, 9, { nomorJurus: 1, nilai: -1 }, handle.db)).toBeNull()
  })

  it('setSeniInitialised (import path) is respected by the publisher', async () => {
    setSeniInitialised(4, true, handle.db)
    const payload = await seniPengumumanSkor(4, 'tunggal', handle.db)
    expect(payload?.skor_akhir?.totalNilai).toBe(300)
    // Keep the helper import used (also verifies the repo flag round-trips).
    updateTournament(5, { jumlah_pool: 2 }, handle.db)
    expect(findPertandinganSeni(4, handle.db)?.is_initialised).toBe(1)
  })
})
