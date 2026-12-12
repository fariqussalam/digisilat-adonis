/**
 * Shared helpers for the schedule (P3) domain tests.
 *
 * Two fixtures are used:
 *  - a disposable **in-memory** SQLite DB migrated from `drizzle/` for anything
 *    that writes (draws, bracket generation, schedules, exports);
 *  - the golden seed imported into a temp file for read-parity tests against the
 *    legacy captures (jadwal/rekap rows, no writes).
 *
 * The shipped `settings.TEMPLATE_BAGAN` value is copied from the golden seed so
 * the bracket matrix exercises the exact hand-authored templates (2..19).
 */
import { bracketTemplates } from '../../../src/db/brackets'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase, type DatabaseHandle } from '../../../src/db/client'
import { runMigrations } from '../../../src/db/migrate'
import {
  createKelas,
  createKontingen,
  createPesilat,
  createTournament,
  findOrCreateUndianTanding,
  listPertandingan,
  listPesertaUndian,
  replacePesertaUndian,
  setSetting,
} from '../../../src/db/repos'
import { generateJadwalForTournament, type BracketUndian } from '../../../src/service/bracket'
import { createSeededRng, shuffleArray, type Rng } from '../../../src/service/draw'
import { importSeedIntoTemp, type TempImport } from '../../db/helpers'

export interface ScheduleDb {
  handle: DatabaseHandle
  tournamentId: number
  kontingenId: number
  close(): void
}

const createdDirs: string[] = []

export function tempDir(prefix = 'digisilat-schedule-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  createdDirs.push(dir)
  return dir
}

/** Read the golden `TEMPLATE_BAGAN` setting as the raw JSON text. */
export function goldenTemplateBaganSetting(): string {
  return bracketTemplates
}

/** Fresh migrated in-memory DB with a tournament + kontingen and the template setting. */
export function createScheduleDb(options: { jumlahGelanggang?: number } = {}): ScheduleDb {
  const handle = openDatabase(':memory:')
  runMigrations(handle.db)
  const tournament = createTournament(
    {
      nama: 'Turnamen Uji',
      jumlah_gelanggang: options.jumlahGelanggang ?? 2,
    },
    handle.db,
  )
  const kontingen = createKontingen({ tournament_id: tournament.id, nama: 'Kontingen Uji' }, handle.db)
  setSetting('TEMPLATE_BAGAN', goldenTemplateBaganSetting(), handle.db)
  return {
    handle,
    tournamentId: tournament.id,
    kontingenId: kontingen.id,
    close() {
      handle.client.close()
    },
  }
}

/** Add a class + `count` athletes, returning the ids. */
export function addKelasWithPesilat(
  db: ScheduleDb,
  count: number,
  nama = `Kelas ${count}`,
): { kelasId: number; pesilatIds: number[] } {
  const kelas = createKelas({ tournament_id: db.tournamentId, nama }, db.handle.db)
  const pesilatIds: number[] = []
  for (let index = 0; index < count; index++) {
    const pesilat = createPesilat(
      {
        tournament_id: db.tournamentId,
        kelas_id: kelas.id,
        kontingen_id: db.kontingenId,
        nama: `${nama} Pesilat ${index + 1}`,
      },
      db.handle.db,
    )
    pesilatIds.push(pesilat.id)
  }
  return { kelasId: kelas.id, pesilatIds }
}

/**
 * Deterministic draw for one class: Fisher–Yates with the given seed, then
 * `nomor_undian = i+1`, exactly like `UndianService.tanding`.
 */
export function seedDraw(
  db: ScheduleDb,
  kelasId: number,
  pesilatIds: number[],
  seed = 1,
): { undianId: number; nomorByPesilat: Record<number, number>; peserta: number[] } {
  const undian = findOrCreateUndianTanding(db.tournamentId, kelasId, db.handle.db)
  const shuffled = shuffleArray([...pesilatIds], createSeededRng(seed))
  replacePesertaUndian(
    undian.id,
    shuffled.map((pesilatId, index) => ({ pesilat_id: pesilatId, nomor_undian: index + 1 })),
    db.handle.db,
  )
  const nomorByPesilat: Record<number, number> = {}
  shuffled.forEach((pesilatId, index) => {
    nomorByPesilat[pesilatId] = index + 1
  })
  return { undianId: undian.id, nomorByPesilat, peserta: shuffled }
}

/** The legacy controller's per-kelas input for generation. */
export function bracketUndianFor(
  db: ScheduleDb,
  kelasId: number,
  undianId: number,
  rng?: Rng,
): BracketUndian {
  const rows = listPesertaUndian(undianId, db.handle.db)
  const peserta: Record<string, number> = {}
  for (const row of rows) {
    if (row.pesilat_id !== null) peserta[String(row.pesilat_id)] = row.nomor_undian
  }
  return { id: undianId, kelas_id: kelasId, jumlahPeserta: rows.length, peserta }
}

/** Open the golden seed in a temp file (read tests) — closes via `close()`. */
export function openGoldenSeed(): TempImport {
  return importSeedIntoTemp()
}

/** Persisted rows for "no write during GET" assertions. */
export function pertandinganRows(db: TempImport | ScheduleDb, tournamentId: number) {
  const database = db.handle.db
  return listPertandingan({ tournamentId }, database).map((row) => ({ ...row }))
}

/** Write a file into a temp dir and return its path. */
export function writeTempFile(dir: string, name: string, data: Uint8Array | string): string {
  const path = join(dir, name)
  if (typeof data === 'string') writeFileSync(path, data)
  else writeFileSync(path, data)
  return path
}

/** Six athletes in draw order; positions 1 and 6 receive BYEs. */
export function createSyntheticBracket() {
  const db = createScheduleDb()
  const { kelasId, pesilatIds } = addKelasWithPesilat(db, 6, 'Kelas Contoh')
  const undian = findOrCreateUndianTanding(db.tournamentId, kelasId, db.handle.db)
  replacePesertaUndian(undian.id, pesilatIds.map((id, index) => ({ pesilat_id: id, nomor_undian: index + 1 })), db.handle.db)
  const created = generateJadwalForTournament([bracketUndianFor(db, kelasId, undian.id)], { id: db.tournamentId }, db.handle.db)
  const byRound = (round: number) => created.filter((row) => row.ronde === round)
  return { db, kelasId, pesilatIds, undianId: undian.id, quarter: byRound(1), semi: byRound(2), final: byRound(3)[0]! }
}
