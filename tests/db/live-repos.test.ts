/**
 * Realtime v2 persistence ports (`src/db/live-repos.ts`).
 *
 * Runs against a disposable import of the golden seed (same pattern as
 * `repos.test.ts`) because `version`/`match_timer` only make sense with real
 * match rows. The same-numeric-id fixtures at the bottom (`9001` in both
 * `pertandingan` and `pertandingan_seni`) pin the key isolation that
 * `match_type` exists for.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { type DatabaseHandle } from '../../src/db/client'
import {
  bumpMatchVersion,
  clearMatchTimer,
  readMatchStatus,
  readMatchTimer,
  readMatchVersion,
  setMatchStatus,
  writeMatchTimer,
} from '../../src/db/live-repos'
import { importSeedIntoTemp, type TempImport } from './helpers'
import type { MatchStatus } from '../../shared/match-state'

const SAME_ID = 9001

let imported: TempImport
let handle: DatabaseHandle
let tandingId: number
let seniId: number

interface IdRow {
  id: number
}

beforeAll(() => {
  imported = importSeedIntoTemp()
  handle = imported.handle

  tandingId = handle.client
    .query<IdRow, []>('SELECT id FROM pertandingan ORDER BY id LIMIT 1')
    .get()!.id
  seniId = handle.client
    .query<IdRow, []>('SELECT id FROM pertandingan_seni ORDER BY id LIMIT 1')
    .get()!.id

  // Minimal valid rows with the SAME numeric id in both match tables.
  const shared = handle.client
    .query<
      {
        tournament_id: number
        kelas_id: number
        kontingen_id: number
        kategori_id: number
        pesilat_seni_id: number
      },
      []
    >(
      `SELECT
         (SELECT id FROM tournament ORDER BY id LIMIT 1) AS tournament_id,
         (SELECT id FROM kelas ORDER BY id LIMIT 1) AS kelas_id,
         (SELECT id FROM kontingen WHERE tournament_id IS NOT NULL ORDER BY id LIMIT 1) AS kontingen_id,
         (SELECT id FROM kategori_seni ORDER BY id LIMIT 1) AS kategori_id,
         (SELECT id FROM pesilat_seni ORDER BY id LIMIT 1) AS pesilat_seni_id`,
    )
    .get()!
  // The seeded pesilat_seni are already scheduled in `ux_pertandingan_seni_slot`
  // (tournament_id, kategori_id, pesilat_seni_id), so add a fresh contestant.
  const freshSeni = handle.client
    .query<IdRow, [number, number, number]>(
      `INSERT INTO pesilat_seni (kategori_seni_id, kontingen_id, tournament_id)
       VALUES (?, ?, ?) RETURNING id`,
    )
    .get(shared.kategori_id, shared.kontingen_id, shared.tournament_id)!
  handle.client
    .query(
      `INSERT INTO pertandingan (id, tournament_id, kelas_id, ronde, jenis, status)
       VALUES (?, ?, ?, 1, 'KUALIFIKASI', 'BELUM_DIMULAI')`,
    )
    .run(SAME_ID, shared.tournament_id, shared.kelas_id)
  handle.client
    .query(
      `INSERT INTO pertandingan_seni (id, tournament_id, kategori_id, pesilat_seni_id, status)
       VALUES (?, ?, ?, ?, 'BELUM_DIMULAI')`,
    )
    .run(SAME_ID, shared.tournament_id, shared.kategori_id, freshSeni.id)
})

afterAll(() => {
  imported.close()
})

describe('version', () => {
  it('defaults to 0 on rows imported before v2', () => {
    expect(readMatchVersion(tandingId, 'tanding', handle.db)).toBe(0)
    expect(readMatchVersion(seniId, 'seni', handle.db)).toBe(0)
    expect(readMatchVersion(SAME_ID, 'tanding', handle.db)).toBe(0)
    expect(readMatchVersion(SAME_ID, 'seni', handle.db)).toBe(0)
  })

  it('treats every seni discipline as the same pertandingan_seni row', () => {
    expect(readMatchVersion(seniId, 'tunggal', handle.db)).toBe(0)
    expect(readMatchVersion(seniId, 'ganda', handle.db)).toBe(0)
    expect(readMatchVersion(seniId, 'regu', handle.db)).toBe(0)
  })

  it('reads 0 for a match that does not exist (bump is the strict one)', () => {
    expect(readMatchVersion(999_999, 'tanding', handle.db)).toBe(0)
  })

  it('increments monotonically and returns the new value', () => {
    expect(bumpMatchVersion(tandingId, 'tanding', handle.db)).toBe(1)
    expect(bumpMatchVersion(tandingId, 'tanding', handle.db)).toBe(2)
    expect(readMatchVersion(tandingId, 'tanding', handle.db)).toBe(2)
  })

  it('rolls back with the surrounding transaction (atomic)', () => {
    const before = readMatchVersion(tandingId, 'tanding', handle.db)
    expect(() =>
      handle.db.transaction((tx) => {
        bumpMatchVersion(tandingId, 'tanding', tx)
        throw new Error('rollback on purpose')
      }),
    ).toThrow('rollback on purpose')
    expect(readMatchVersion(tandingId, 'tanding', handle.db)).toBe(before)
  })

  it('throws for an unknown match instead of acking a phantom mutation', () => {
    expect(() => bumpMatchVersion(999_999, 'tanding', handle.db)).toThrow(
      /no tanding match with id 999999/,
    )
    expect(() => bumpMatchVersion(999_999, 'ganda', handle.db)).toThrow(
      /no ganda match with id 999999/,
    )
  })

  it('keeps tanding and seni isolated for the same numeric id', () => {
    bumpMatchVersion(SAME_ID, 'tanding', handle.db)
    bumpMatchVersion(SAME_ID, 'tanding', handle.db)
    bumpMatchVersion(SAME_ID, 'regu', handle.db)

    expect(readMatchVersion(SAME_ID, 'tanding', handle.db)).toBe(2)
    expect(readMatchVersion(SAME_ID, 'seni', handle.db)).toBe(1)
  })
})

describe('timer', () => {
  const timer = {
    mode: 'countdown' as const,
    running: true,
    startedAt: 1_700_000_000_000,
    durationSeconds: 120,
    updatedAt: '2026-12-11 10:00:00',
  }

  it('round-trips every LiveTimer field', () => {
    writeMatchTimer(tandingId, 'tanding', timer, handle.db)
    expect(readMatchTimer(tandingId, 'tanding', handle.db)).toEqual(timer)
  })

  it('upserts instead of inserting a second row', () => {
    const stopped = {
      ...timer,
      running: false,
      startedAt: 0,
      durationSeconds: 45,
      updatedAt: '2026-12-11 10:01:00',
    }
    writeMatchTimer(tandingId, 'tanding', stopped, handle.db)
    expect(readMatchTimer(tandingId, 'tanding', handle.db)).toEqual(stopped)
    expect(
      handle.client
        .query<{ n: number }, [number]>(
          "SELECT count(*) AS n FROM match_timer WHERE match_type = 'tanding' AND pertandingan_id = ?",
        )
        .get(tandingId)!.n,
    ).toBe(1)
  })

  it('shares one row across the seni disciplines for the same match', () => {
    writeMatchTimer(seniId, 'tunggal', timer, handle.db)
    expect(readMatchTimer(seniId, 'ganda', handle.db)).toEqual(timer)
    expect(readMatchTimer(seniId, 'regu', handle.db)).toEqual(timer)
    expect(readMatchTimer(seniId, 'seni', handle.db)).toEqual(timer)
  })

  it('clears the row and is idempotent', () => {
    clearMatchTimer(tandingId, 'tanding', handle.db)
    expect(readMatchTimer(tandingId, 'tanding', handle.db)).toBeNull()
    expect(() => clearMatchTimer(tandingId, 'tanding', handle.db)).not.toThrow()
  })

  it('isolates tanding and seni timers for the same numeric id', () => {
    const tandingTimer = { ...timer, mode: 'countdown' as const, durationSeconds: 180 }
    const seniTimer = { ...timer, mode: 'countup' as const, durationSeconds: 0 }

    // No rows yet for SAME_ID (the tanding one above was cleared).
    writeMatchTimer(SAME_ID, 'tanding', tandingTimer, handle.db)
    writeMatchTimer(SAME_ID, 'seni', seniTimer, handle.db)

    expect(readMatchTimer(SAME_ID, 'tanding', handle.db)).toEqual(tandingTimer)
    expect(readMatchTimer(SAME_ID, 'seni', handle.db)).toEqual(seniTimer)

    clearMatchTimer(SAME_ID, 'tanding', handle.db)
    expect(readMatchTimer(SAME_ID, 'tanding', handle.db)).toBeNull()
    expect(readMatchTimer(SAME_ID, 'seni', handle.db)).toEqual(seniTimer)
  })

  it('is STRICT: a non-integer started_at is rejected', () => {
    expect(() =>
      handle.client
        .query(
          `INSERT INTO match_timer
             (match_type, pertandingan_id, mode, running, started_at, duration_seconds, updated_at)
           VALUES ('tanding', ?, 'countdown', 0, 'not-an-integer', 0, '2026-12-11 10:00:00')`,
        )
        .run(tandingId),
    ).toThrow()
  })

  it('rejects an unknown mode / non-boolean running (CHECK constraints)', () => {
    expect(() =>
      handle.client
        .query(
          `INSERT INTO match_timer
             (match_type, pertandingan_id, mode, running, started_at, duration_seconds, updated_at)
           VALUES ('tanding', ?, 'sideways', 0, 0, 0, '2026-12-11 10:00:00')`,
        )
        .run(tandingId),
    ).toThrow()
    expect(() =>
      handle.client
        .query(
          `INSERT INTO match_timer
             (match_type, pertandingan_id, mode, running, started_at, duration_seconds, updated_at)
           VALUES ('tanding', ?, 'countdown', 2, 0, 0, '2026-12-11 10:00:00')`,
        )
        .run(tandingId),
    ).toThrow()
  })
})

describe('status', () => {
  it('reads the seeded status', () => {
    // The importer drops pertandingan#11, so the first remaining tanding row is
    // #12 (SELESAI); this only asserts the read path returns a real enum.
    const statuses: readonly (MatchStatus | null)[] = ['BELUM_DIMULAI', 'BERJALAN', 'SELESAI']
    expect(statuses).toContain(readMatchStatus(tandingId, 'tanding', handle.db))
    expect(statuses).toContain(readMatchStatus(seniId, 'seni', handle.db))
  })

  it('writes the lifecycle status and stamps updated_at', () => {
    const before = handle.client
      .query<{ updated_at: string }, [number]>('SELECT updated_at FROM pertandingan WHERE id = ?')
      .get(tandingId)!.updated_at

    setMatchStatus(tandingId, 'tanding', 'BERJALAN', handle.db)
    expect(readMatchStatus(tandingId, 'tanding', handle.db)).toBe('BERJALAN')
    setMatchStatus(tandingId, 'tanding', 'SELESAI', handle.db)
    expect(readMatchStatus(tandingId, 'tanding', handle.db)).toBe('SELESAI')

    const after = handle.client
      .query<{ updated_at: string }, [number]>('SELECT updated_at FROM pertandingan WHERE id = ?')
      .get(tandingId)!.updated_at
    expect(after).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    expect(after).not.toBe(before)
  })

  it('maps every seni discipline to pertandingan_seni', () => {
    setMatchStatus(seniId, 'tunggal', 'BERJALAN', handle.db)
    expect(readMatchStatus(seniId, 'seni', handle.db)).toBe('BERJALAN')
    setMatchStatus(seniId, 'regu', 'SELESAI', handle.db)
    expect(readMatchStatus(seniId, 'ganda', handle.db)).toBe('SELESAI')
  })

  it('returns null for an unknown match', () => {
    expect(readMatchStatus(999_999, 'tanding', handle.db)).toBeNull()
    expect(readMatchStatus(999_999, 'ganda', handle.db)).toBeNull()
  })

  it('keeps tanding and seni isolated for the same numeric id', () => {
    setMatchStatus(SAME_ID, 'tanding', 'SELESAI', handle.db)
    setMatchStatus(SAME_ID, 'seni', 'BERJALAN', handle.db)

    expect(readMatchStatus(SAME_ID, 'tanding', handle.db)).toBe('SELESAI')
    expect(readMatchStatus(SAME_ID, 'seni', handle.db)).toBe('BERJALAN')
  })
})
