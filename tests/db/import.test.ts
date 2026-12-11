/**
 * Import / cleanup / parity tests against the golden legacy seed DB.
 *
 * Row-count expectation = `legacy/fixtures/db/meta.json` MINUS the documented
 * cleanup (audit 02 §9.4/§10.4). `adonis_schema`/`users` are legacy framework
 * tables and are intentionally not carried into the clean schema; the derived
 * score tables do not exist in legacy, so their counts are asserted explicitly.
 */
import { Database } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { runMigrations } from '../../src/db/migrate'
import { importSeedIntoTemp, legacyMeta, seedDbPath, type TempImport } from './helpers'

let imported: TempImport

beforeAll(() => {
  imported = importSeedIntoTemp()
})

afterAll(() => {
  imported.close()
})

/** meta.json counts minus the rows the importer deliberately drops. */
const EXPECTED_COUNTS: Record<string, number> = {
  tournament: 3,
  kelas: 30, // 31 − kelas#1 (tournament NULL)
  kategori_seni: 12, // 14 − #16 (tournament NULL) − #3 (deleted tournament 3)
  kontingen: 40, // 41 − #6 (dangling, unreferenced); #5 is kept + neutralised
  jabatan: 4, // 5 − #1 (deleted tournament 3)
  pesilat: 12, // 14 − #2 (tournament NULL) − #3 (deleted tournament 3)
  pesilat_seni: 6,
  anggota_seni: 0,
  officials: 4, // 5 − #1 (deleted tournament 3)
  settings: 2,
  undian: 5,
  peserta_undian: 12,
  pertandingan: 10, // 11 − #11 (orphan, jenis NULL, no child row)
  kualifikasi: 6,
  eliminasi: 4,
  pertandingan_seni: 3,
  // Normalised score tables (legacy kept these in the JSON blobs).
  tanding_penilaian: 184,
  seni_penilaian: 0, // seeded seni blobs are NULL/''/'{}' ⇒ no scores to extract
  legacy_ref: 1,
}

describe('db:import — row-count parity with meta.json', () => {
  it('matches meta.json for untouched tables and the documented deltas elsewhere', () => {
    const meta = legacyMeta()
    for (const [table, expected] of Object.entries(EXPECTED_COUNTS)) {
      const actual = imported.handle.client
        .query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`)
        .get()?.n
      expect(actual, `${table} count`).toBe(expected)
    }
    // Every table that is neither legacy-framework nor derived must equal meta.
    const untouched = [
      'tournament',
      'pesilat_seni',
      'anggota_seni',
      'settings',
      'undian',
      'peserta_undian',
      'kualifikasi',
      'eliminasi',
      'pertandingan_seni',
    ]
    for (const table of untouched) expect(EXPECTED_COUNTS[table]).toBe(meta.table_counts[table])
  })

  it('keeps legacy framework tables out of the clean schema', () => {
    const names = new Set(
      imported.handle.client
        .query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name),
    )
    expect(names.has('users')).toBe(false)
    expect(names.has('adonis_schema')).toBe(false)
  })

  it('preserves legacy ids and their gaps', () => {
    const clients = imported.handle.client
    expect(clients.query('SELECT id FROM tournament ORDER BY id').all()).toEqual([
      { id: 5 },
      { id: 6 },
      { id: 10 },
    ])
    expect(clients.query('SELECT id FROM pertandingan ORDER BY id').all().map((row: any) => row.id)).toEqual([
      12, 13, 14, 15, 16, 17, 18, 19, 20, 21,
    ])
    // sqlite_sequence must continue from the legacy watermark, not from count.
    const seq = clients
      .query<{ name: string; seq: number }, []>("SELECT name, seq FROM sqlite_sequence WHERE name IN ('pesilat','pertandingan') ORDER BY name")
      .all()
    expect(seq).toEqual([
      { name: 'pertandingan', seq: 21 },
      { name: 'pesilat', seq: 17 },
    ])
  })
})

describe('db:import — integrity', () => {
  it('has foreign_keys ON and an empty foreign_key_check', () => {
    const pragma = imported.handle.client.query<{ foreign_keys: number }, []>('PRAGMA foreign_keys').get()
    expect(pragma?.foreign_keys).toBe(1)
    expect(imported.handle.client.query('PRAGMA foreign_key_check').all()).toEqual([])
    expect(imported.handle.client.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' })
    expect(imported.result.fkViolations).toEqual([])
  })

  it('enforces STRICT tables and CHECK enums', () => {
    const strict = imported.handle.client
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE '%STRICT%' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%'",
      )
      .all()
    // 19 legacy tables + `match_timer` (realtime v2, STRICT).
    expect(strict.length).toBe(20)

    expect(() =>
      imported.handle.client.exec("INSERT INTO pertandingan (tournament_id, kelas_id, ronde, jenis) VALUES (5, 3, 1, 'NOPE')"),
    ).toThrow()
    expect(() =>
      imported.handle.client.exec(
        "INSERT INTO pertandingan (tournament_id, kelas_id, ronde, jenis, status) VALUES (5, 3, 1, 'KUALIFIKASI', 'SEMENTARA_BERJALAN')",
      ),
    ).toThrow()
    expect(() => imported.handle.client.exec("INSERT INTO tournament (nama, is_active) VALUES ('x', 2)")).toThrow()
  })

  it('keeps exactly one active tournament (partial unique index)', () => {
    expect(() => imported.handle.client.exec("UPDATE tournament SET is_active = 1 WHERE id = 6")).toThrow()
    expect(
      imported.handle.client.query('SELECT id FROM tournament WHERE is_active = 1').all(),
    ).toEqual([{ id: 5 }])
  })
})

describe('db:import — cleanup of the known dirty rows', () => {
  it('drops kelas#1, kategori_seni#16, pesilat#2, pertandingan#11', () => {
    const client = imported.handle.client
    expect(client.query('SELECT id FROM kelas WHERE id = 1').get()).toBeNull()
    expect(client.query('SELECT id FROM kategori_seni WHERE id = 16').get()).toBeNull()
    expect(client.query('SELECT id FROM pesilat WHERE id = 2').get()).toBeNull()
    expect(client.query('SELECT id FROM pertandingan WHERE id = 11').get()).toBeNull()
    const report = imported.result.report as { dropped: { table: string; id: number }[] }
    expect(report.dropped).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: 'kelas', id: 1 }),
        expect.objectContaining({ table: 'kategori_seni', id: 16 }),
        expect.objectContaining({ table: 'pesilat', id: 2 }),
        expect.objectContaining({ table: 'pertandingan', id: 11 }),
      ]),
    )
  })

  it('neutralises kontingen#5 and preserves its legacy tournament id in legacy_ref', () => {
    const row = imported.handle.client.query<{ tournament_id: number | null }, []>('SELECT tournament_id FROM kontingen WHERE id = 5').get()
    expect(row?.tournament_id).toBeNull()
    expect(
      imported.handle.client
        .query('SELECT entity, row_id, field, value FROM legacy_ref')
        .all(),
    ).toEqual([{ entity: 'kontingen', row_id: 5, field: 'tournament_id', value: 3 }])
  })

  it('normalises alasan_kemenangan to canonical enum + raw label', () => {
    const rows = imported.handle.client
      .query('SELECT id, alasan_kemenangan AS canonical, alasan_kemenangan_label AS label FROM pertandingan WHERE alasan_kemenangan IS NOT NULL ORDER BY id')
      .all()
    expect(rows).toEqual([
      { id: 12, canonical: 'MENANG_TEKNIK', label: 'Menang Teknk' },
      { id: 14, canonical: 'MENANG_ANGKA', label: 'Menang Angka' },
      { id: 18, canonical: 'MENANG_MUTLAK', label: 'Menang Mutlak' },
    ])
  })

  it('normalises statuses / booleans / seni jenis / undian type', () => {
    const client = imported.handle.client
    const statuses = client.query('SELECT DISTINCT status FROM pertandingan ORDER BY status').all()
    expect(statuses.map((row: any) => row.status).sort()).toEqual(['BELUM_DIMULAI', 'BERJALAN', 'SELESAI'])
    expect(client.query('SELECT DISTINCT jenis FROM kategori_seni ORDER BY jenis').all().map((row: any) => row.jenis)).toEqual([
      'GANDA',
      'REGU',
      'TUNGGAL',
    ])
    expect(client.query('SELECT DISTINCT type FROM undian ORDER BY type').all()).toEqual([{ type: 'seni' }, { type: 'tanding' }])
    expect(client.query('SELECT DISTINCT is_locked FROM undian').all()).toEqual([{ is_locked: 0 }])
    for (const table of ['tournament', 'pertandingan_seni']) {
      for (const column of table === 'tournament' ? ['is_active', 'jadwal_generated', 'jadwal_seni_generated'] : ['diskualifikasi', 'is_initialised']) {
        const bad = client
          .query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table} WHERE ${column} NOT IN (0, 1)`)
          .get()?.n
        expect(bad, `${table}.${column}`).toBe(0)
      }
    }
  })

  it('keeps the legacy datetime format and original seeded timestamps', () => {
    const row = imported.handle.client
      .query<{ created_at: string | null; updated_at: string | null }, []>('SELECT created_at, updated_at FROM tournament WHERE id = 5')
      .get()
    expect(row).toEqual({ created_at: null, updated_at: '2021-06-20 17:02:59' })
    const bad = imported.handle.client
      .query<{ n: number }, []>(
        "SELECT count(*) AS n FROM pertandingan WHERE updated_at IS NOT NULL AND updated_at NOT GLOB '????-??-?? ??:??:??'",
      )
      .get()?.n
    expect(bad).toBe(0)
  })
})

describe('db:import — settings templates', () => {
  it('copies TEMPLATE_BAGAN / TEMPLATE_TANDING byte-for-byte', () => {
    const seed = new Database(seedDbPath(), { readonly: true })
    try {
      const source = seed.query('SELECT setting_type, setting_value FROM settings ORDER BY id').all() as {
        setting_type: string
        setting_value: string
      }[]
      const target = imported.handle.client
        .query<{ setting_type: string; setting_value: string }, []>('SELECT setting_type, setting_value FROM settings ORDER BY id')
        .all()
      expect(target).toEqual(source)
      expect(target.find((row) => row.setting_type === 'TEMPLATE_BAGAN')?.setting_value.length).toBe(3701)
      expect(target.find((row) => row.setting_type === 'TEMPLATE_TANDING')?.setting_value.length).toBe(1146)
    } finally {
      seed.close()
    }
  })
})

describe('db:import — JSON score extraction', () => {
  it('extracts tanding score rows per match in insertion order', () => {
    const client = imported.handle.client
    const perMatch = client
      .query<{ pertandingan_id: number; n: number }, []>(
        'SELECT pertandingan_id, count(*) AS n FROM tanding_penilaian GROUP BY pertandingan_id ORDER BY pertandingan_id',
      )
      .all()
    expect(perMatch).toEqual([
      { pertandingan_id: 12, n: 73 },
      { pertandingan_id: 13, n: 4 },
      { pertandingan_id: 14, n: 34 },
      { pertandingan_id: 18, n: 73 },
    ])
    const scores = imported.result.report as { scores: { per_match: { tanding: Record<string, number> } } }
    expect(scores.scores.per_match.tanding).toEqual({
      12: 73,
      13: 4,
      14: 34,
      15: 0,
      16: 0,
      17: 0,
      18: 73,
      19: 0,
      20: 0,
      21: 0,
    })
  })

  it('preserves the number|string nilaiString union and absent-key quirks', () => {
    const rows = imported.handle.client
      .query('SELECT sudut, ronde, indikator, nilai, nilai_string, posisi FROM tanding_penilaian WHERE pertandingan_id = 13 AND juri_no = 1 ORDER BY posisi')
      .all()
    expect(rows).toEqual([
      { sudut: 'merah', ronde: 2, indikator: '+', nilai: 1, nilai_string: '1', posisi: 0 },
      { sudut: 'merah', ronde: 1, indikator: '+', nilai: 1, nilai_string: '1', posisi: 1 },
      { sudut: 'biru', ronde: 1, indikator: '+', nilai: 3, nilai_string: '3', posisi: 2 },
      { sudut: 'biru', ronde: 1, indikator: '+', nilai: 3, nilai_string: '3', posisi: 3 },
    ])
    // Combos keep the pair string while `nilai` is the numeric sum.
    const combo = imported.handle.client
      .query("SELECT nilai, nilai_string FROM tanding_penilaian WHERE nilai_string LIKE '\"%\"' LIMIT 1")
      .get() as { nilai: number; nilai_string: string } | null
    expect(combo).not.toBeNull()
    expect(JSON.parse(combo!.nilai_string)).toMatch(/^\d\+\d$/)
  })

  it('imports seeded seni blobs as uninitialised (no fabricated score tree)', () => {
    const rows = imported.handle.client
      .query('SELECT id, is_initialised, skor_akhir, status FROM pertandingan_seni ORDER BY id')
      .all()
    expect(rows).toEqual([
      { id: 4, is_initialised: 0, skor_akhir: null, status: 'BELUM_DIMULAI' },
      { id: 5, is_initialised: 0, skor_akhir: null, status: 'BERJALAN' },
      { id: 6, is_initialised: 0, skor_akhir: null, status: 'BELUM_DIMULAI' },
    ])
    const count = imported.handle.client.query('SELECT count(*) AS n FROM seni_penilaian').get() as { n: number }
    expect(count.n).toBe(0)
  })
})

describe('db:import — report + idempotency', () => {
  it('writes migration_report.json with counts, drops, normalisations and checks', () => {
    expect(existsSync(imported.reportFile)).toBe(true)
    const report = JSON.parse(readFileSync(imported.reportFile, 'utf8'))
    expect(report.source.counts.pertandingan).toBe(11)
    expect(report.target.counts.pertandingan).toBe(10)
    expect(report.dropped_count).toBeGreaterThanOrEqual(4)
    expect(report.neutralised).toEqual([
      { table: 'kontingen', id: 5, column: 'tournament_id', from: 3, to: null },
    ])
    expect(report.scores.tanding_penilaian).toBe(184)
    expect(report.checks.foreign_key_violations).toEqual([])
    expect(report.checks.integrity_check).toBe('ok')
  })

  it('is idempotent: re-running migrations on the imported DB is a no-op', () => {
    expect(() => runMigrations(imported.handle.db)).not.toThrow()
  })
})
