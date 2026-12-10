/**
 * DOCX print smoke test.
 *
 * Renders the three frozen `templates/*.docx` with synthetic data (no DB),
 * unzips `word/document.xml` and asserts the substituted names/headings. The
 * ZIP is not byte-identical to the legacy easy-template-x 2.0.0 output (the
 * rewrite pins 8.1.1), but the rendered document text is: a v2-vs-v8 comparison
 * for all four legacy data shapes produced identical text (see task report).
 */
import { describe, expect, test } from 'bun:test'
import JSZip from 'jszip'
import {
  DOCX_TEMPLATES,
  renderDocx,
  type JadwalSeniAllPoolData,
  type JadwalSeniPoolData,
  type JadwalTandingAllData,
  type JadwalTandingGelanggangData,
  type SeniJadwalRow,
  type TandingJadwalRow,
} from '../../src/exports/docx'

function tandingRow(overrides: Partial<TandingJadwalRow> = {}): TandingJadwalRow {
  return {
    nomor_partai: 1,
    nomor_gelanggang: 1,
    kelas: 'A Putra',
    merah_nama: 'Andi Pratama',
    merah_kontingen: 'Makassar',
    biru_nama: 'Budi Santoso',
    biru_kontingen: 'Gowa',
    jenis: 'TANDING',
    ronde: 1,
    ...overrides,
  }
}

function seniRow(overrides: Partial<SeniJadwalRow> = {}): SeniJadwalRow {
  return {
    nomor_penampil: '1',
    pesilat: 'Sari Dewi',
    kontingen: 'Makassar',
    kategori: 'Tunggal Putri',
    ...overrides,
  }
}

/** Visible text of `word/document.xml` (tags stripped, entities decoded). */
async function documentText(docx: Buffer): Promise<string> {
  expect(docx.subarray(0, 2).toString()).toBe('PK')
  const zip = await JSZip.loadAsync(new Uint8Array(docx))
  const entry = zip.file('word/document.xml')
  if (!entry) throw new Error('rendered DOCX has no word/document.xml')
  const xml = await entry.async('string')
  return xml
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

describe('template-gelanggang-list-all.docx', () => {
  test('renders {pertandinganList} rows', async () => {
    const data: JadwalTandingAllData = {
      pertandinganList: [
        tandingRow(),
        tandingRow({
          nomor_partai: 2,
          nomor_gelanggang: 3,
          kelas: 'B Putra',
          merah_nama: 'Cici Lestari',
          merah_kontingen: 'Maros',
          biru_nama: 'Dodi Saputra',
          biru_kontingen: 'Palu',
          jenis: 'KUALIFIKASI',
          ronde: 2,
        }),
      ],
    }

    const docx = await renderDocx(DOCX_TEMPLATES.jadwalTandingAll, data)
    expect(docx.length).toBeGreaterThan(5_000)

    const text = await documentText(docx)
    expect(text).toContain('Jadwal Tanding')
    for (const expected of [
      'Andi Pratama',
      '(Makassar)',
      'Budi Santoso',
      '(Gowa)',
      'Cici Lestari',
      'Dodi Saputra',
      'A Putra',
      'B Putra',
      'TANDING',
      'KUALIFIKASI',
    ]) {
      expect(text).toContain(expected)
    }
    expect(text).not.toContain('{pertandinganList}')
    expect(text).not.toContain('{nomor_partai}')
    expect(text).not.toContain('{merah_nama}')
  })
})

describe('template-gelanggang-list.docx', () => {
  test('renders the single {jadwalList} entry and its {idx} rows', async () => {
    const data: JadwalTandingGelanggangData = {
      jadwalList: [
        {
          nomor_gelanggang: '2',
          pertandinganList: [
            tandingRow({ idx: 1 }),
            tandingRow({ idx: 2, nomor_partai: 7, merah_nama: 'Eka Putri' }),
          ],
        },
      ],
    }

    const docx = await renderDocx(DOCX_TEMPLATES.jadwalTandingGelanggang, data)
    const text = await documentText(docx)

    expect(text).toContain('GELANGGANG 2')
    expect(text).toContain('Andi Pratama')
    expect(text).toContain('Eka Putri')
    expect(text).not.toContain('{jadwalList}')
    expect(text).not.toContain('{idx}')
    expect(text).not.toContain('{nomor_gelanggang}')
  })
})

describe('template-pool-list.docx', () => {
  test('renders the all-pool {pool} loop with idx/nomor_pool', async () => {
    const data: JadwalSeniAllPoolData = {
      pool: [
        {
          idx: 1,
          nomor_pool: '3',
          pertandinganList: [seniRow()],
        },
        {
          idx: 2,
          nomor_pool: '4',
          pertandinganList: [
            seniRow({ nomor_penampil: '2', pesilat: 'Tari Anjani', kontingen: 'Gowa' }),
          ],
        },
      ],
    }

    const docx = await renderDocx(DOCX_TEMPLATES.jadwalSeniPool, data)
    const text = await documentText(docx)

    for (const expected of [
      'GELANGGANG 1',
      'GELANGGANG 2',
      'POOL 3',
      'POOL 4',
      'Jadwal Seni Pool 3',
      'Jadwal Seni Pool 4',
      'Sari Dewi',
      'Tari Anjani',
      'Makassar',
      'Gowa',
    ]) {
      expect(text).toContain(expected)
    }
    expect(text).not.toContain('{pool}')
    expect(text).not.toContain('{idx}')
    expect(text).not.toContain('{nomor_penampil}')
  })

  test('legacy single-pool shape reproduces the legacy empty-body print', async () => {
    // Verified against the running legacy oracle: GET
    // /pertandingan/cetak-jadwal/pool/1 returns a 1,903,397-byte DOCX whose
    // document text is only `PENYISIHAN HARI, TANGGAL WAKTU`. The whole template
    // body is inside `{#pool}` and the legacy controller passes no `pool` key
    // (JadwalSeniController.js:161-166), so the table is dropped. easy-template-x
    // 2.0.0 and 8.1.1 behave identically; we preserve the legacy data shape.
    const legacyShape: JadwalSeniPoolData = {
      nomor_pool: '3',
      pertandinganList: [seniRow()],
    }

    const docx = await renderDocx(DOCX_TEMPLATES.jadwalSeniPool, legacyShape)
    const text = await documentText(docx)

    expect(text).toContain('PENYISIHAN')
    expect(text).not.toContain('Sari Dewi')
    expect(text).not.toContain('{pool}')
  })
})

describe('renderDocx guards', () => {
  test('rejects template names outside the three frozen templates', async () => {
    await expect(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      renderDocx('../config.json' as any, { pertandinganList: [] }),
    ).rejects.toThrow(/Unknown DOCX template/)
  })
})
