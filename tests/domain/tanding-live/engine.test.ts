import { addTandingBracket } from '../../db/helpers'
/**
 * Tanding live engine tests (P4) — scoring math, last-entry deletion, round
 * clamping, match lifecycle, winner announcements and the lost-update fix,
 * exercised against the normalised `tanding_penilaian` rows of a disposable copy
 * of the golden seed.
 *
 * Domain vectors from `docs/audit/03-tanding-engine.md` §9:
 *  - entries are one `nilai` object (a 1+3 combo is a single 4-point entry),
 *  - per-round/grand totals are plain signed sums (penalties negative),
 *  - `hapus-skor` removes the *last* `(juri, ronde, sudut)` entry, twice removes
 *    two,
 *  - `kontrol-ronde` 0 → 1 and 4 → 3,
 *  - winner announcement feeds the next bracket round through `pemenang`.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { openDatabase, type DatabaseHandle } from '../../../src/db/client'
import {
  findPertandingan,
  listTandingPenilaian,
  setPertandinganStatus,
  updatePertandingan,
} from '../../../src/db/repos'
import type { TandingPayload } from '../../../src/domain/payloads/tanding'
import {
  getTandingMatchData,
  hapusSkor,
  inputSkor,
  isBlankPertandinganData,
  kontrolRonde,
  mulaiPertandingan,
  normaliseReason,
  pengumumanPemenang,
  pengumumanPemenangBaru,
  sameOriginRedirectTarget,
} from '../../../src/domain/tanding-live'
import {
  getPertandinganAktif,
  getPertandinganList,
  prosesPertandingan,
} from '../../../src/domain/jadwal-tanding'
import { importSeedIntoTemp, type TempImport } from '../../db/helpers'

let imported: TempImport
let handle: DatabaseHandle

beforeEach(() => {
  imported = importSeedIntoTemp()
  handle = openDatabase(imported.dbFile)
  addTandingBracket(handle.client)
})

afterEach(() => {
  handle.client.close()
  imported.close()
})

function db(): DatabaseHandle['db'] {
  return handle.db
}

/** Per-judge per-round signed totals (penalties negative) — the client math. */
function roundTotal(payload: TandingPayload, juri: number, ronde: number, sudut: 'merah' | 'biru'): number {
  return payload.dewanJuri[String(juri)]!.penilaian
    .filter((nilai) => nilai.ronde === ronde && nilai.sudut === sudut)
    .reduce((total, nilai) => total + nilai.nilai, 0)
}

function grandTotal(payload: TandingPayload, juri: number, sudut: 'merah' | 'biru'): number {
  return payload.dewanJuri[String(juri)]!.penilaian
    .filter((nilai) => nilai.sudut === sudut)
    .reduce((total, nilai) => total + nilai.nilai, 0)
}

/* ------------------------------------------------------------------------- */
/* input-skor                                                                 */
/* ------------------------------------------------------------------------- */

describe('inputSkor — append semantics and scoring math', () => {
  it('appends one Nilai entry per call and keeps insertion order', () => {
    // Seeded match 13 judge 1 already has 4 captured entries (4 rounds shape
    // documented in fixture tanding-get-data).
    const before = getTandingMatchData(13, db())!
    expect(before.dewanJuri['1']!.penilaian).toHaveLength(4)

    const payload = inputSkor(
      13,
      1,
      { sudut: 'merah', ronde: 1, indikator: '+', nilai: 3, nilaiString: 3 },
      db(),
    )!
    expect(payload.dewanJuri['1']!.penilaian).toHaveLength(5)
    expect(payload.dewanJuri['1']!.penilaian.at(-1)).toEqual({
      sudut: 'merah',
      ronde: 1,
      indikator: '+',
      nilai: 3,
      nilaiString: 3,
    })

    const rows = listTandingPenilaian(13, 1, db())
    expect(rows.map((row) => row.posisi)).toEqual([0, 1, 2, 3, 4])
  })

  it('keeps a 1+3 combo as a single 4-point entry (not two entries)', () => {
    const payload = inputSkor(
      13,
      2,
      { sudut: 'merah', ronde: 1, indikator: '+', nilai: 4, nilaiString: '1+3' },
      db(),
    )!
    expect(payload.dewanJuri['2']!.penilaian).toHaveLength(1)
    const entry = payload.dewanJuri['2']!.penilaian[0]!
    expect(entry.nilai).toBe(4)
    expect(entry.nilaiString).toBe('1+3')
  })

  it('computes 3-round signed totals from the emitted entries', () => {
    inputSkor(13, 3, { sudut: 'merah', ronde: 1, indikator: '+', nilai: 3, nilaiString: 3 }, db())
    inputSkor(13, 3, { sudut: 'biru', ronde: 1, indikator: '+', nilai: 3, nilaiString: 3 }, db())
    inputSkor(13, 3, { sudut: 'merah', ronde: 2, indikator: '+', nilai: 2, nilaiString: '1+1' }, db())
    inputSkor(13, 3, { sudut: 'biru', ronde: 2, indikator: '-', nilai: -2, nilaiString: -2 }, db())
    inputSkor(13, 3, { sudut: 'merah', ronde: 3, indikator: '+', nilai: 1, nilaiString: 1 }, db())

    let payload = getTandingMatchData(13, db())!
    expect(roundTotal(payload, 3, 1, 'merah')).toBe(3)
    expect(roundTotal(payload, 3, 1, 'biru')).toBe(3)
    expect(roundTotal(payload, 3, 2, 'merah')).toBe(2)
    expect(roundTotal(payload, 3, 2, 'biru')).toBe(-2)
    expect(roundTotal(payload, 3, 3, 'merah')).toBe(1)
    expect(grandTotal(payload, 3, 'merah')).toBe(6)
    expect(grandTotal(payload, 3, 'biru')).toBe(1)

    // Judge vote: higher grand total wins; this judge votes merah.
    expect(grandTotal(payload, 3, 'merah')).toBeGreaterThan(grandTotal(payload, 3, 'biru'))

    // Penalty via the juri page button.
    inputSkor(13, 3, { sudut: 'biru', ronde: 3, indikator: '-', nilai: -10, nilaiString: -10 }, db())
    payload = getTandingMatchData(13, db())!
    expect(grandTotal(payload, 3, 'biru')).toBe(-9)
  })

  it('rejects invalid event payloads as a silent no-op (no broadcast)', () => {
    expect(inputSkor(9999, 1, { sudut: 'merah', ronde: 1, nilai: 1 }, db())).toBeNull()
    expect(inputSkor(13, 0, { sudut: 'merah', ronde: 1, nilai: 1 }, db())).toBeNull()
    expect(inputSkor(13, 6, { sudut: 'merah', ronde: 1, nilai: 1 }, db())).toBeNull()
    expect(inputSkor(13, 1, { sudut: 'kuning', ronde: 1, nilai: 1 }, db())).toBeNull()
    expect(inputSkor(13, 1, { sudut: 'merah', ronde: 1, nilai: 'satu' }, db())).toBeNull()
    // The row set is unchanged by the rejected calls.
    expect(listTandingPenilaian(13, 1, db())).toHaveLength(4)
  })

  it('clamps out-of-range scoring rounds into the schema CHECK range', () => {
    const high = inputSkor(13, 4, { sudut: 'merah', ronde: 9, nilai: 1 }, db())!
    expect(high.dewanJuri['4']!.penilaian[0]!.ronde).toBe(3)
    const low = inputSkor(13, 4, { sudut: 'merah', ronde: 0, nilai: 1 }, db())!
    expect(low.dewanJuri['4']!.penilaian.at(-1)!.ronde).toBe(1)
  })

  it('omits indikator/nilaiString when the client sent them absent (socket quirk)', () => {
    const payload = inputSkor(13, 5, { sudut: 'merah', nilai: 1, ronde: 1 }, db())!
    expect(payload.dewanJuri['5']!.penilaian[0]).toEqual({ sudut: 'merah', ronde: 1, nilai: 1 })
  })

  it('touches pertandingan.updated_at like the legacy save()', () => {
    expect(findPertandingan(13, db())!.updated_at).toBeNull()
    inputSkor(13, 1, { sudut: 'merah', ronde: 1, nilai: 1 }, db())
    const updated = findPertandingan(13, db())!.updated_at!
    expect(updated).not.toBeNull()
    expect(updated).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  })
})

/* ------------------------------------------------------------------------- */
/* hapus-skor                                                                 */
/* ------------------------------------------------------------------------- */

describe('hapusSkor — removes the LAST matching entry only', () => {
  it('deletes the newest (juri, ronde, sudut) entry, one per call', () => {
    inputSkor(13, 2, { sudut: 'merah', ronde: 1, nilai: 1 }, db())
    inputSkor(13, 2, { sudut: 'merah', ronde: 1, nilai: 3 }, db())
    expect(listTandingPenilaian(13, 2, db())).toHaveLength(2)

    const first = hapusSkor(13, 2, 1, 'merah', db())!
    expect(first.dewanJuri['2']!.penilaian).toEqual([{ sudut: 'merah', ronde: 1, nilai: 1 }])

    const second = hapusSkor(13, 2, 1, 'merah', db())!
    expect(second.dewanJuri['2']!.penilaian).toEqual([])

    // Nothing left ⇒ null ⇒ the realtime layer suppresses the broadcast.
    expect(hapusSkor(13, 2, 1, 'merah', db())).toBeNull()
  })

  it('matches ronde strictly (legacy findLastIndex) and ignores other corners', () => {
    inputSkor(13, 2, { sudut: 'merah', ronde: 2, nilai: 1 }, db())
    expect(hapusSkor(13, 2, 1, 'merah', db())).toBeNull()
    expect(hapusSkor(13, 2, 2, 'biru', db())).toBeNull()
    expect(hapusSkor(13, 2, 2, 'merah', db())).not.toBeNull()
  })

  it('does not touch other judges', () => {
    inputSkor(13, 1, { sudut: 'merah', ronde: 1, nilai: 1 }, db())
    const payload = hapusSkor(13, 2, 1, 'merah', db())
    // Judge 2 had its own entries from the previous test? No: fresh DB per test,
    // so judge 2 has none of its own ⇒ no-op.
    expect(payload).toBeNull()
    expect(getTandingMatchData(13, db())!.dewanJuri['1']!.penilaian).toHaveLength(5)
  })
})

/* ------------------------------------------------------------------------- */
/* kontrol-ronde                                                              */
/* ------------------------------------------------------------------------- */

describe('kontrolRonde — clamp 1..3 and persist the scoring round', () => {
  it('clamps 0 → 1, 4 → 3, keeps 2', () => {
    expect(kontrolRonde(13, 0, db())).toBe(1)
    expect(findPertandingan(13, db())!.skor_ronde).toBe(1)
    expect(getTandingMatchData(13, db())!.ronde).toBe(1)

    expect(kontrolRonde(13, 4, db())).toBe(3)
    expect(findPertandingan(13, db())!.skor_ronde).toBe(3)
    expect(getTandingMatchData(13, db())!.ronde).toBe(3)

    expect(kontrolRonde(13, 2, db())).toBe(2)
    expect(getTandingMatchData(13, db())!.ronde).toBe(2)
  })

  it('never throws for a missing match (legacy null-dereferenced)', () => {
    expect(kontrolRonde(9999, 2, db())).toBe(2)
  })
})

/* ------------------------------------------------------------------------- */
/* mulai-pertandingan                                                         */
/* ------------------------------------------------------------------------- */

describe('mulaiPertandingan — arena lifecycle', () => {
  it('starts a match and resets the other BERJALAN match of the arena', () => {
    expect(getPertandinganAktif(1, 5, db())!.id).toBe(18)

    const result = mulaiPertandingan(14, '1', null, db())
    expect(result).not.toBeNull()
    expect(result!.status).toBe('BERJALAN')
    expect(result!.initialised).toBe(false) // seeded match already has a blob

    expect(findPertandingan(14, db())!.status).toBe('BERJALAN')
    expect(findPertandingan(18, db())!.status).toBe('BELUM_DIMULAI')
  })

  it('does not reset other matches when an explicit status is posted (Hentikan)', () => {
    setPertandinganStatus(18, 'BERJALAN', db())
    const result = mulaiPertandingan(14, '1', 'BELUM_DIMULAI', db())
    expect(result!.status).toBe('BELUM_DIMULAI')
    // "Hentikan" only touches the posted match (legacy :34).
    expect(findPertandingan(18, db())!.status).toBe('BERJALAN')
    expect(findPertandingan(14, db())!.status).toBe('BELUM_DIMULAI')
  })

  it('initialises data_pertandingan when absent, whitespace or "{}"', () => {
    // Match 21 (final) is seeded with NULL data_pertandingan.
    expect(findPertandingan(21, db())!.data_pertandingan).toBeNull()
    const fresh = mulaiPertandingan(21, '1', null, db())!
    expect(fresh.initialised).toBe(true)
    const initialised = JSON.parse(findPertandingan(21, db())!.data_pertandingan!) as TandingPayload
    expect(initialised.id).toBe(21)
    expect(Object.keys(initialised.dewanJuri)).toEqual(['1', '2', '3', '4', '5'])
    expect(initialised.dewanJuri['1']!.penilaian).toEqual([])

    // `isBlank` parity: whitespace and the broken legacy `'{}'` re-initialise.
    updatePertandingan(19, { data_pertandingan: '   ' }, db())
    expect(mulaiPertandingan(19, '1', null, db())!.initialised).toBe(true)

    updatePertandingan(20, { data_pertandingan: '{}' }, db())
    expect(mulaiPertandingan(20, '1', null, db())!.initialised).toBe(true)
    const repaired = JSON.parse(findPertandingan(20, db())!.data_pertandingan!) as TandingPayload
    expect(repaired.id).toBe(20)

    // An existing valid blob is left untouched (legacy only initialised blanks).
    const before = findPertandingan(13, db())!.data_pertandingan
    expect(mulaiPertandingan(13, '1', null, db())!.initialised).toBe(false)
    expect(findPertandingan(13, db())!.data_pertandingan).toBe(before)
  })

  it('returns null for an unknown match (legacy 500 → 404)', () => {
    expect(mulaiPertandingan(9999, '1', null, db())).toBeNull()
  })

  it('isBlankPertandinganData documents the exact legacy semantics', () => {
    expect(isBlankPertandinganData(null)).toBe(true)
    expect(isBlankPertandinganData(undefined)).toBe(true)
    expect(isBlankPertandinganData('')).toBe(true)
    expect(isBlankPertandinganData('  \n ')).toBe(true)
    expect(isBlankPertandinganData('{}')).toBe(true) // plan §6 #9 fix
    expect(isBlankPertandinganData('{"id":1}')).toBe(false)
  })
})

/* ------------------------------------------------------------------------- */
/* pengumuman-pemenang (legacy JSON API)                                      */
/* ------------------------------------------------------------------------- */

describe('pengumumanPemenang — legacy JSON announcement', () => {
  it('stores winner, reason label and parsed points, leaving status untouched', () => {
    const result = pengumumanPemenang(
      {
        pertandingan_id: 13,
        sudut: 'merah',
        alasan: 'Menang Teknk',
        skor_merah: '53',
        skor_biru: '38',
        now: new Date('2026-01-02T03:04:05Z'),
      },
      db(),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return

    const row = findPertandingan(13, db())!
    expect(row.pemenang).toBe('MERAH')
    expect(row.alasan_kemenangan).toBe('MENANG_TEKNIK')
    // The raw label (including the seeded typo) is what the views print.
    expect(row.alasan_kemenangan_label).toBe('Menang Teknk')
    expect(row.skor_merah).toBe(53)
    expect(row.skor_biru).toBe(38)
    expect(row.status).toBe('BELUM_DIMULAI') // legacy never wrote SELESAI
    expect(row.tanggal_pertandingan).toBe('2026-01-02 10:04:05') // Asia/Jakarta

    const payload = getTandingMatchData(13, db())!
    expect(payload.pemenang).toBe('MERAH')
    expect(payload.alasan_kemenangan).toBe('Menang Teknk')
    expect(payload.skor_merah).toBe(53)
    expect(payload.skor_biru).toBe(38)
  })

  it('maps unknown reasons to LAINNYA and missing points to null', () => {
    const result = pengumumanPemenang(
      { pertandingan_id: 13, sudut: 'biru', alasan: 'Kemenangan Khusus' },
      db(),
    )
    expect(result.ok).toBe(true)
    const row = findPertandingan(13, db())!
    expect(row.alasan_kemenangan).toBe('LAINNYA')
    expect(row.alasan_kemenangan_label).toBe('Kemenangan Khusus')
    expect(row.skor_merah).toBeNull()
    expect(row.skor_biru).toBeNull()
    // 0 is deliberately stored as 0 (the payload composer omits it, legacy quirk).
    expect(row.pemenang).toBe('BIRU')
  })

  it('answers 400/404 for invalid input instead of a null dereference', () => {
    expect(pengumumanPemenang({ pertandingan_id: 13, sudut: 'pilih sudut' }, db())).toMatchObject({
      ok: false,
      status: 400,
    })
    expect(pengumumanPemenang({ pertandingan_id: 9999, sudut: 'merah' }, db())).toMatchObject({
      ok: false,
      status: 404,
    })
  })
})

/* ------------------------------------------------------------------------- */
/* pengumuman-pemenang-baru (dewan form)                                      */
/* ------------------------------------------------------------------------- */

describe('pengumumanPemenangBaru — live announcement + winner propagation', () => {
  const baseValues = {
    pertandingan_id: '13',
    sudut: 'biru',
    alasan_kemenangan: 'Menang Angka',
    poin_merah: '3',
    poin_biru: '5',
    pemenang_juri_1: 'biru',
    pemenang_juri_2: 'merah',
  }

  it('Menang Angka stores real points + ordered hasil_seri and redirects same-origin', () => {
    const result = pengumumanPemenangBaru(
      {
        pertandingan_id: 13,
        sudut: 'biru',
        alasan_kemenangan: 'Menang Angka',
        poin_merah: '3',
        poin_biru: '5',
        url: '/tanding/gelanggang/1/dewan',
        values: baseValues,
        now: new Date('2026-01-02T03:04:05Z'),
      },
      db(),
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.redirect).toBe('/tanding/gelanggang/1/dewan')

    const row = findPertandingan(13, db())!
    expect(row.pemenang).toBe('BIRU')
    expect(row.alasan_kemenangan).toBe('MENANG_ANGKA')
    expect(row.alasan_kemenangan_label).toBe('Menang Angka')
    expect(row.skor_merah).toBe(3)
    expect(row.skor_biru).toBe(5)
    expect(JSON.parse(row.hasil_seri!)).toEqual([
      { nomor_juri: '1', pemenang: 'biru' },
      { nomor_juri: '2', pemenang: 'merah' },
    ])

    const payload = getTandingMatchData(13, db())!
    expect(payload.pemenang).toBe('BIRU')
    expect(payload.skor_merah).toBe(3)
    expect(payload.skor_biru).toBe(5)
    // The display page reads `hasil_seri` from the payload (composer parses the
    // JSON column).
    expect(payload.hasil_seri).toEqual([
      { nomor_juri: '1', pemenang: 'biru' },
      { nomor_juri: '2', pemenang: 'merah' },
    ])
  })

  it('propagates the announced winner into the next bracket round (schedule consistency)', () => {
    // Final 14 is fed by matches 12 (merah) and 13 (biru). Before the
    // announcement its blue side is match 13's current winner (MERAH → pesilat 6).
    const before = prosesPertandingan(findPertandingan(14, db())!, db())!
    expect(before.biru && !('isBye' in before.biru) ? before.biru.id : null).toBe(6)

    pengumumanPemenangBaru(
      {
        pertandingan_id: 13,
        sudut: 'biru',
        alasan_kemenangan: 'Menang Angka',
        poin_merah: '3',
        poin_biru: '5',
        values: baseValues,
      },
      db(),
    )

    const after = prosesPertandingan(findPertandingan(14, db())!, db())!
    expect(after.biru && !('isBye' in after.biru) ? after.biru.nama : null).toBe('Atlet 7')
    expect(after.biru && !('isBye' in after.biru) ? after.biru.id : null).toBe(7)

    // The schedule list (what /pertandingan/jadwal/tanding renders) sees it too.
    const final = getPertandinganList({ kelas: 3 }, 5, true, db()).find((match) => match.id === 14)!
    expect(final.biru && !('isBye' in final.biru) ? final.biru.id : null).toBe(7)
  })

  it('non-Menang-Angka reasons store the legacy 1/0 win flag instead of points', () => {
    const result = pengumumanPemenangBaru(
      {
        pertandingan_id: 13,
        sudut: 'merah',
        alasan_kemenangan: 'Menang Teknik',
        poin_merah: '99',
        poin_biru: '2',
        url: '/tanding/gelanggang/1',
        values: { ...baseValues, sudut: 'merah', alasan_kemenangan: 'Menang Teknik' },
      },
      db(),
    )
    expect(result.ok).toBe(true)
    const row = findPertandingan(13, db())!
    expect(row.pemenang).toBe('MERAH')
    expect(row.alasan_kemenangan).toBe('MENANG_TEKNIK')
    expect(row.skor_merah).toBe(1)
    expect(row.skor_biru).toBe(0)
    // hasil_seri is only written for Menang Angka.
    expect(row.hasil_seri).toBeNull()
  })

  it('rejects an open redirect: only same-origin paths survive', () => {
    expect(sameOriginRedirectTarget('/tanding/gelanggang/1/dewan?for_printed=1')).toBe(
      '/tanding/gelanggang/1/dewan?for_printed=1',
    )
    expect(sameOriginRedirectTarget('https://evil.example/phish')).toBe('/')
    expect(sameOriginRedirectTarget('//evil.example/phish')).toBe('/')
    expect(sameOriginRedirectTarget('/\\evil.example')).toBe('/')
    expect(sameOriginRedirectTarget('javascript:alert(1)')).toBe('/')
    expect(sameOriginRedirectTarget(null)).toBe('/')
    expect(sameOriginRedirectTarget('')).toBe('/')

    const result = pengumumanPemenangBaru(
      {
        pertandingan_id: 13,
        sudut: 'merah',
        alasan_kemenangan: 'Menang Mutlak',
        url: 'https://evil.example/phish',
      },
      db(),
    )
    expect(result.ok && result.redirect).toBe('/')
  })

  it('handles "menang angka" without tie-break radios (hasil_seri = [])', () => {
    const result = pengumumanPemenangBaru(
      {
        pertandingan_id: 13,
        sudut: 'merah',
        alasan_kemenangan: 'Menang Angka',
        poin_merah: '7',
        poin_biru: '6',
        values: { pertandingan_id: '13', sudut: 'merah', alasan_kemenangan: 'Menang Angka' },
      },
      db(),
    )
    expect(result.ok).toBe(true)
    const row = findPertandingan(13, db())!
    expect(JSON.parse(row.hasil_seri!)).toEqual([])
    expect(row.skor_merah).toBe(7)
  })

  it('answers 400/404 like findOrFail', () => {
    expect(pengumumanPemenangBaru({ pertandingan_id: 13, sudut: 'pilih sudut' }, db())).toMatchObject({
      ok: false,
      status: 400,
    })
    expect(pengumumanPemenangBaru({ pertandingan_id: 9999, sudut: 'merah' }, db())).toMatchObject({
      ok: false,
      status: 404,
    })
  })
})

/* ------------------------------------------------------------------------- */
/* Reason canonicalisation                                                    */
/* ------------------------------------------------------------------------- */

describe('normaliseReason — canonical enum + raw label (audit 03 §8.3.5)', () => {
  it('maps labels case-insensitively and keeps the label verbatim', () => {
    expect(normaliseReason('Menang Angka')).toEqual({
      canonical: 'MENANG_ANGKA',
      label: 'Menang Angka',
    })
    expect(normaliseReason('menang teknk')).toEqual({
      canonical: 'MENANG_TEKNIK',
      label: 'menang teknk',
    })
    expect(normaliseReason('  Menang   MUTLAK ')).toEqual({
      canonical: 'MENANG_MUTLAK',
      label: '  Menang   MUTLAK ',
    })
    expect(normaliseReason('MENANG_WMP')!.canonical).toBe('MENANG_WMP')
  })

  it('falls back to LAINNYA for unknown text and null for empty input', () => {
    expect(normaliseReason('Kemenangan Khusus')).toEqual({
      canonical: 'LAINNYA',
      label: 'Kemenangan Khusus',
    })
    expect(normaliseReason(null)).toEqual({ canonical: null, label: null })
    expect(normaliseReason(undefined)).toEqual({ canonical: null, label: null })
    expect(normaliseReason('   ')).toEqual({ canonical: null, label: null })
  })
})

/* ------------------------------------------------------------------------- */
/* Reads                                                                      */
/* ------------------------------------------------------------------------- */

describe('getTandingMatchData', () => {
  it('returns null for an unknown match', () => {
    expect(getTandingMatchData(9999, db())).toBeNull()
  })
})

/* ------------------------------------------------------------------------- */
/* Concurrency (lost-update fix)                                              */
/* ------------------------------------------------------------------------- */

describe('concurrent input-skor — no lost entries (audit 05 §7.2 fix)', () => {
  it('keeps all 10 parallel entries for one match/judge', async () => {
    const baseline = listTandingPenilaian(13, 5, db()).length
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, index) =>
        Promise.resolve().then(() =>
          inputSkor(
            13,
            5,
            {
              sudut: 'merah',
              ronde: 1,
              indikator: '+',
              nilai: 1,
              nilaiString: `parallel-${index + 1}`,
            },
            db(),
          ),
        ),
      ),
    )
    expect(results.every((payload) => payload !== null)).toBe(true)

    const rows = listTandingPenilaian(13, 5, db())
    expect(rows.length).toBe(baseline + 10)
    const markers = rows
      .map((row) => (row.nilai_string === null ? null : JSON.parse(row.nilai_string)))
      .filter((marker): marker is string => typeof marker === 'string')
    expect(new Set(markers).size).toBe(10)
    for (let index = 1; index <= 10; index++) {
      expect(markers.filter((marker) => marker === `parallel-${index}`)).toHaveLength(1)
    }

    // The broadcast payload (composer) contains every kept entry too.
    const payload = getTandingMatchData(13, db())!
    expect(payload.dewanJuri['5']!.penilaian).toHaveLength(baseline + 10)
  })

  it('keeps parallel entries from different judges (no cross-judge loss)', async () => {
    const baseline = new Map<number, number>()
    for (let judge = 1; judge <= 5; judge++) baseline.set(judge, listTandingPenilaian(13, judge, db()).length)

    await Promise.all(
      Array.from({ length: 20 }, (_, index) => {
        const judge = (index % 5) + 1
        return Promise.resolve().then(() =>
          inputSkor(13, judge, { sudut: 'biru', ronde: 2, nilai: 1, nilaiString: `j${judge}-${index}` }, db()),
        )
      }),
    )

    for (let judge = 1; judge <= 5; judge++) {
      expect(listTandingPenilaian(13, judge, db()).length).toBe(baseline.get(judge)! + 4)
    }
  })
})
