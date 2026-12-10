/**
 * Payload parity — the compatibility cornerstone.
 *
 * The frozen JSON shapes are asserted deep-equal against the captured legacy
 * fixtures. Two fixture facts are documented rather than "normalised away":
 *
 *  1. `tanding-pertandingan-data-13.json` was captured by `capture-services.js`
 *     AFTER the socket scenarios mutated the throwaway DB: `kontrol-ronde`
 *     moved the scoring round to 2 and `input-skor` appended a 5th judge entry
 *     (`{sudut:"merah",nilai:1,ronde:1}` — no `indikator`, no `nilaiString`).
 *     The test replays exactly those two legacy writes, then compares. The
 *     pristine state is also asserted against `socket/tanding-get-data.json`.
 *  2. `seni-pertandingan-data-5.json` is a known-broken seeded match:
 *     `data_pertandingan == "{}"`, so legacy emits only the re-attached fields.
 *     That is the exact contract for an uninitialised match and is asserted
 *     without any normalisation.
 *
 * The only comparison masking is the capture harness's own rule: timestamps
 * generated during capture (year 2025+) are replaced with `__CAPTURE_TIME__`.
 * Seeded 2021 timestamps are part of the fixture.
 */
import { deepStrictEqual } from 'node:assert'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../src/db/client'
import {
  addSeniPenilaian,
  addTandingPenilaian,
  setScoringRound,
  setSeniInitialised,
} from '../../src/db/repos'
import { hitungSkorSeni, seniPayload, type SeniPayload } from '../../src/domain/payloads/seni'
import { tandingPayload } from '../../src/domain/payloads/tanding'
import { importSeedIntoTemp, maskCaptureTimes, serviceFixture, socketFixture, type TempImport } from './helpers'

let imported: TempImport
let handle: DatabaseHandle

beforeAll(() => {
  imported = importSeedIntoTemp()
  // `importDatabase` closes its own handle; tests open a second one.
  handle = openDatabase(imported.dbFile)
})

afterAll(() => {
  handle.client.close()
  imported.close()
})

function deepEqual(actual: unknown, expected: unknown): void {
  deepStrictEqual(actual, expected)
}

describe('tanding payload — fixtures/legacy/services/tanding-pertandingan-data-13.json', () => {
  it('matches the pristine socket capture before the replay mutations', () => {
    const payload = tandingPayload(13, handle.db)
    const fixture = (socketFixture('tanding-get-data') as { receive: { payload: unknown } }).receive.payload
    deepEqual(payload, fixture)
  })

  it('matches the captured service payload after replaying kontrol-ronde + input-skor', () => {
    // Deterministic replay of the two mutating socket scenarios (capture order).
    setScoringRound(13, 2, handle.db)
    addTandingPenilaian(
      { pertandingan_id: 13, juri_no: 1, sudut: 'merah', ronde: 1, nilai: 1 },
      handle.db,
    )

    const payload = tandingPayload(13, handle.db)
    const fixture = serviceFixture('tanding-pertandingan-data-13') as Record<string, unknown>
    // The fixture already carries '__CAPTURE_TIME__'; mask our capture-run write.
    deepEqual(maskCaptureTimes(payload), fixture)

    // Explicit spot checks of the quirks the fixture encodes.
    const typed = payload as {
      ronde: number
      pemenang: string
      updated_at?: string
      dewanJuri: Record<string, { penilaian: { sudut: string; ronde: number; nilai: number; nilaiString?: number | string; indikator?: string }[] }>
    }
    expect(typed.ronde).toBe(2)
    expect(typed.pemenang).toBe('MERAH')
    expect(typed.updated_at).toBeDefined()
    const last = typed.dewanJuri['1']!.penilaian.at(-1)!
    expect(last).toEqual({ sudut: 'merah', ronde: 1, nilai: 1 })
    expect('nilaiString' in last).toBe(false)
    expect('indikator' in last).toBe(false)
  })

  it('never serves the stale data_pertandingan cache', () => {
    handle.client.exec("UPDATE pertandingan SET data_pertandingan = '{\"bogus\":true}' WHERE id = 13")
    const payload = tandingPayload(13, handle.db)
    const fixture = serviceFixture('tanding-pertandingan-data-13') as Record<string, unknown>
    // The fixture already carries '__CAPTURE_TIME__'; mask our capture-run write.
    deepEqual(maskCaptureTimes(payload), fixture)
  })

  it('returns null for an unknown match (JSON-safe legacy equivalent)', () => {
    expect(tandingPayload(9999, handle.db)).toBeNull()
  })
})

describe('seni payload — fixtures/legacy/services/seni-pertandingan-data-5.json', () => {
  it('reproduces the known-broken uninitialised match exactly', () => {
    const payload = seniPayload(5, handle.db)
    deepEqual(payload, serviceFixture('seni-pertandingan-data-5'))
    // The legacy blob was `{}`: no id / dewanJuri / skor_akhir / diskualifikasi.
    expect(Object.keys(payload as object)).toEqual([
      'pesilat',
      'kategori',
      'nomor_pool',
      'nomor_penampil',
      'tanggal_pertandingan',
    ])
  })

  it('restores the legacy kontingen.tournament_id (3) via legacy_ref', () => {
    const payload = seniPayload(5, handle.db) as SeniPayload
    expect(payload.pesilat?.kontingen).toEqual({
      id: 5,
      created_at: '2021-03-15 08:08:50',
      updated_at: '2021-03-15 14:31:52',
      nama: 'Sulawesi Selatan',
      tournament_id: 3,
    })
  })
})

describe('seni drop-high/drop-low aggregate (audit 04 §3.5 fixtures)', () => {
  it('tunggal card publishes 456', () => {
    // J1=100−5+55=150, J2=100−1+55=154, J3=100+0+52=152,
    // J4=100−2+56=154, J5=100−10+54=144 ⇒ max J2, min J5 ⇒ 754−154−144.
    const card: Record<number, { pengurangan: number; kemantapan: number }> = {
      1: { pengurangan: 5, kemantapan: 55 },
      2: { pengurangan: 1, kemantapan: 55 },
      3: { pengurangan: 0, kemantapan: 52 },
      4: { pengurangan: 2, kemantapan: 56 },
      5: { pengurangan: 10, kemantapan: 54 },
    }
    setSeniInitialised(4, true, handle.db)
    for (const [juri, values] of Object.entries(card)) {
      for (let i = 0; i < values.pengurangan; i++) {
        addSeniPenilaian(
          {
            pertandingan_seni_id: 4,
            juri_no: Number(juri),
            kind: 'pengurangan',
            component: String((i % 14) + 1),
            value: -1,
            posisi: i,
          },
          handle.db,
        )
      }
      addSeniPenilaian(
        { pertandingan_seni_id: 4, juri_no: Number(juri), kind: 'kemantapan', value: values.kemantapan },
        handle.db,
      )
    }

    const payload = seniPayload(4, handle.db) as SeniPayload
    expect(payload.dewanJuri).toBeDefined()
    expect(payload.diskualifikasi).toBe(0)
    expect(payload.skor_akhir).toBeNull()
    const juri1 = payload.dewanJuri!['1'] as { daftarNilai: { jumlahNilai: number }[] }
    expect(juri1.daftarNilai).toHaveLength(14)
    expect(juri1.daftarNilai.reduce((sum, jurus) => sum + jurus.jumlahNilai, 0)).toBe(100)

    const score = hitungSkorSeni(payload.dewanJuri!, 'tunggal')
    expect(score.totalNilai).toBe(456)
    expect(score.nilaiTeratas).toBe(154)
    expect(score.nilaiTerendah).toBe(144)
    expect(score.juriTeratas.nomorJuri).toBe(2) // first of the tied 154s
    expect(score.juriTerendah.nomorJuri).toBe(5)
  })

  it('ganda card publishes 216', () => {
    // J1=30+25+20−(5+10)=60, J2=79, J3=71, J4=66, J5=82 ⇒ 358−82−60.
    const card: Record<number, { serangBela: number; kemantapan: number; penghayatan: number; penalties: [string, number][] }> = {
      1: { serangBela: 30, kemantapan: 25, penghayatan: 20, penalties: [['keluar-garis', 1], ['w-10', 1]] },
      2: { serangBela: 32, kemantapan: 26, penghayatan: 21, penalties: [] },
      3: { serangBela: 31, kemantapan: 25, penghayatan: 20, penalties: [['w-5', 1]] },
      4: { serangBela: 30, kemantapan: 24, penghayatan: 22, penalties: [['w-10', 1]] },
      5: { serangBela: 33, kemantapan: 27, penghayatan: 22, penalties: [] },
    }
    setSeniInitialised(6, true, handle.db)
    for (const [juri, values] of Object.entries(card)) {
      const juriNo = Number(juri)
      addSeniPenilaian({ pertandingan_seni_id: 6, juri_no: juriNo, kind: 'ganda_nilai', component: 'serang_bela', value: values.serangBela }, handle.db)
      addSeniPenilaian({ pertandingan_seni_id: 6, juri_no: juriNo, kind: 'ganda_nilai', component: 'kemantapan', value: values.kemantapan }, handle.db)
      addSeniPenilaian({ pertandingan_seni_id: 6, juri_no: juriNo, kind: 'ganda_nilai', component: 'penghayatan', value: values.penghayatan }, handle.db)
      for (const [key, count] of values.penalties) {
        addSeniPenilaian({ pertandingan_seni_id: 6, juri_no: juriNo, kind: 'ganda_hukuman', component: key, value: count }, handle.db)
      }
    }

    const payload = seniPayload(6, handle.db) as SeniPayload
    const juri1 = payload.dewanJuri!['1'] as { nilaiHukuman: Record<string, number> }
    expect(juri1.nilaiHukuman).toEqual({
      'keluar-garis': 1,
      'senjata-jatuh': 0,
      'senjata-tidak-jatuh': 0,
      'senjata-diluar-arena': 0,
      'senjata-tidak-sesuai': 0,
      'w-5': 0,
      'w-10': 1,
    })
    const score = hitungSkorSeni(payload.dewanJuri!, 'ganda')
    expect(score.totalNilai).toBe(216)
    expect(score.nilaiTeratas).toBe(82)
    expect(score.nilaiTerendah).toBe(60)
  })
})
