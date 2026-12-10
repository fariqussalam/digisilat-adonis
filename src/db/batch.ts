/**
 * Batched SQLite loaders — the anti-N+1 toolkit for the read-heavy screens.
 *
 * The legacy services resolved every relation per row (audit 03 §11): one kelas
 * lookup, one child-row lookup, a recursive feeder walk and two
 * pesilat+kontingen lookups **per match**, plus three lookups per seni pool row.
 * `docs/PERFORMANCE.md` records the measured cost (jadwal tanding: 112 SQL
 * statements for 9 matches on the seeded DB). This module answers the same
 * questions with a constant number of `IN (...)` queries.
 *
 * ## Contract
 *
 * Loaders are **read-only** and return exactly what the per-row repository
 * functions return (same rows, same `null` vs `undefined` semantics), so the
 * frozen JSON/HTML payloads stay byte-identical:
 *
 * - `loadKelasMap`, `loadKontingenMap`, `loadKategoriSeniMap`, `loadPesilatSeniMap`
 *   → `Map<id, row | null>` (null = the row does not exist, cached so a missing
 *   id is never re-queried),
 * - `loadPesilatRelations` → `{rows: Map<id, PesilatWithRelations | null>,
 *   legacyTournament}` — pesilat + its `kelas` + its `kontingen` in 1 + ≤3
 *   queries, plus the complete `kontingen → legacy tournament_id` override map,
 * - `TandingGraph` — the bracket graph (matches, `kualifikasi`/`eliminasi` child
 *   rows, participant relations) loaded by closure, with the recursive
 *   `findRootPertandingan` walk performed in memory.
 *
 * `IN (...)` lists are chunked (`SQLITE_MAX_VARIABLE_NUMBER` safe) and every
 * method is idempotent, so a caller can mix `prime*` (one query for a whole
 * tournament) with lazy `ensure*` (safety net for rows outside the primed set,
 * e.g. a feeder pointing at another tournament after a hand-edited DB).
 */
import { and, eq, inArray } from 'drizzle-orm'
import type { Db } from './client'
import { db as appDb } from './client'
import {
  eliminasi,
  jabatan,
  kategoriSeni,
  kelas,
  kontingen,
  kualifikasi,
  legacyRef,
  pertandingan,
  pesilat,
  pesilatSeni,
} from './schema'
import type {
  Eliminasi,
  Jabatan,
  KategoriSeni,
  Kelas,
  Kontingen,
  Kualifikasi,
  Pertandingan,
  Pesilat,
  PesilatSeni,
} from './schema'
import { pesilatSnapshot, type PesilatRelationRow, type PesilatSnapshot } from './snapshots'

/** SQLite's default `SQLITE_MAX_VARIABLE_NUMBER` is 999; stay well below it. */
export const IN_CHUNK = 400

/** Split an id list into chunks safe for a single `IN (...)` clause. */
export function chunkIds(ids: Iterable<number>, size: number = IN_CHUNK): number[][] {
  const unique = new Set<number>()
  for (const id of ids) if (Number.isFinite(id)) unique.add(id)
  const list = [...unique]
  const chunks: number[][] = []
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size))
  return chunks
}

/* ------------------------------------------------------------------------- */
/* Single-table batched lookups                                               */
/* ------------------------------------------------------------------------- */

export function loadKelasMap(ids: Iterable<number>, database: Db = appDb()): Map<number, Kelas | null> {
  const rows = new Map<number, Kelas | null>()
  for (const chunk of chunkIds(ids)) {
    for (const row of database.select().from(kelas).where(inArray(kelas.id, chunk)).all()) {
      rows.set(row.id, row)
    }
  }
  return rows
}

export function loadJabatanMap(ids: Iterable<number>, database: Db = appDb()): Map<number, Jabatan | null> {
  const rows = new Map<number, Jabatan | null>()
  for (const chunk of chunkIds(ids)) {
    for (const row of database.select().from(jabatan).where(inArray(jabatan.id, chunk)).all()) {
      rows.set(row.id, row)
    }
  }
  return rows
}

export function loadKontingenMap(
  ids: Iterable<number>,
  database: Db = appDb(),
): Map<number, Kontingen | null> {
  const rows = new Map<number, Kontingen | null>()
  for (const chunk of chunkIds(ids)) {
    for (const row of database.select().from(kontingen).where(inArray(kontingen.id, chunk)).all()) {
      rows.set(row.id, row)
    }
  }
  return rows
}

export function loadKategoriSeniMap(
  ids: Iterable<number>,
  database: Db = appDb(),
): Map<number, KategoriSeni | null> {
  const rows = new Map<number, KategoriSeni | null>()
  for (const chunk of chunkIds(ids)) {
    for (const row of database.select().from(kategoriSeni).where(inArray(kategoriSeni.id, chunk)).all()) {
      rows.set(row.id, row)
    }
  }
  return rows
}

export function loadPesilatSeniMap(
  ids: Iterable<number>,
  database: Db = appDb(),
): Map<number, PesilatSeni | null> {
  const rows = new Map<number, PesilatSeni | null>()
  for (const chunk of chunkIds(ids)) {
    for (const row of database.select().from(pesilatSeni).where(inArray(pesilatSeni.id, chunk)).all()) {
      rows.set(row.id, row)
    }
  }
  return rows
}

/** `legacy_ref` values the payload composers must preserve (`entity`/`field`). */
export function loadLegacyRefMap(
  entity: string,
  field: string,
  rowIds: Iterable<number>,
  database: Db = appDb(),
): Map<number, number> {
  const overrides = new Map<number, number>()
  for (const chunk of chunkIds(rowIds)) {
    const rows = database
      .select({ rowId: legacyRef.row_id, value: legacyRef.value })
      .from(legacyRef)
      .where(
        and(eq(legacyRef.entity, entity), eq(legacyRef.field, field), inArray(legacyRef.row_id, chunk)),
      )
      .all()
    for (const row of rows) overrides.set(row.rowId, row.value)
  }
  return overrides
}

/* ------------------------------------------------------------------------- */
/* Pesilat + relations (the legacy `getPesilatTanding` snapshot)              */
/* ------------------------------------------------------------------------- */

/**
 * Batch equivalent of `findPesilatWithRelations` for many ids:
 * `pesilat` (1) + its `kelas` (≤1) + its `kontingen` (≤1) + `legacy_ref` (≤1).
 *
 * `legacyTournament` is the complete `kontingen → legacy tournament_id` override
 * map for the loaded rows (the payload contract needs it, see
 * `src/db/snapshots.ts`); callers that only need the rows can ignore it.
 */
export function loadPesilatRelations(
  ids: Iterable<number>,
  database: Db = appDb(),
): { rows: Map<number, PesilatRelationRow | null>; legacyTournament: Map<number, number> } {
  const rows = new Map<number, PesilatRelationRow | null>()
  const requested = [...new Set(ids)]
  const pesilatRows = new Map<number, Pesilat>()
  for (const chunk of chunkIds(requested)) {
    for (const row of database.select().from(pesilat).where(inArray(pesilat.id, chunk)).all()) {
      pesilatRows.set(row.id, row)
    }
  }

  const kelasMap = loadKelasMap(
    [...pesilatRows.values()].map((row) => row.kelas_id),
    database,
  )
  const kontingenIds = [...pesilatRows.values()]
    .map((row) => row.kontingen_id)
    .filter((id): id is number => id !== null)
  const kontingenMap = loadKontingenMap(kontingenIds, database)
  const legacyTournament = loadLegacyRefMap('kontingen', 'tournament_id', kontingenIds, database)

  for (const row of pesilatRows.values()) {
    rows.set(row.id, {
      ...row,
      kelas: kelasMap.get(row.kelas_id) ?? null,
      kontingen: row.kontingen_id === null ? null : kontingenMap.get(row.kontingen_id) ?? null,
    })
  }
  // Cache the misses so callers can ask about unknown ids without re-querying.
  for (const id of requested) if (!rows.has(id)) rows.set(id, null)
  return { rows, legacyTournament }
}

/**
 * Batch equivalent of `findPesilatSeniWithRelations` for many ids:
 * `pesilat_seni` (1) + `kategori_seni` (≤1) + `kontingen` (≤1).
 */
export function loadPesilatSeniRelations(
  ids: Iterable<number>,
  database: Db = appDb(),
): Map<number, { pesilat: PesilatSeni; kategori: KategoriSeni | null; kontingen: Kontingen | null } | null> {
  const rows = new Map<number, { pesilat: PesilatSeni; kategori: KategoriSeni | null; kontingen: Kontingen | null } | null>()
  const requested = [...new Set(ids)]
  const pesilatRows = new Map<number, PesilatSeni>()
  for (const chunk of chunkIds(requested)) {
    for (const row of database.select().from(pesilatSeni).where(inArray(pesilatSeni.id, chunk)).all()) {
      pesilatRows.set(row.id, row)
    }
  }
  const kategoriMap = loadKategoriSeniMap(
    [...pesilatRows.values()].map((row) => row.kategori_seni_id),
    database,
  )
  const kontingenMap = loadKontingenMap(
    [...pesilatRows.values()].map((row) => row.kontingen_id),
    database,
  )
  for (const row of pesilatRows.values()) {
    rows.set(row.id, {
      pesilat: row,
      kategori: kategoriMap.get(row.kategori_seni_id) ?? null,
      kontingen: kontingenMap.get(row.kontingen_id) ?? null,
    })
  }
  for (const id of requested) if (!rows.has(id)) rows.set(id, null)
  return rows
}

/* ------------------------------------------------------------------------- */
/* Tanding bracket graph                                                      */
/* ------------------------------------------------------------------------- */

/** Recursive feeder resolution result (`findRootPertandingan`). */
export type PesertaRoot = PesilatRelationRow | { isBye: true } | null

/**
 * Bracket graph for a set of matches: the match rows, their `kualifikasi` /
 * `eliminasi` child rows and the participant relations, loaded once and resolved
 * in memory.
 *
 * `ensureClosure(seedIds)` follows `eliminasi` feeders to a fixed point
 * (`kualifikasi` rows have no children), then `preloadParticipants()` batch-loads
 * every pesilat a bye/winner walk can reach. After that every query-free call
 * below is exact — the inline per-id fallbacks exist only for rows that a
 * hand-edited DB points at from outside the primed set.
 */
export class TandingGraph {
  private readonly database: Db
  private readonly matchRows = new Map<number, Pertandingan>()
  private readonly matchMisses = new Set<number>()
  private readonly kualifikasiRows = new Map<number, Kualifikasi | null>()
  private readonly eliminasiRows = new Map<number, Eliminasi | null>()
  private readonly kelasRows = new Map<number, Kelas | null>()
  private readonly relationRows = new Map<number, PesilatRelationRow | null>()
  private readonly legacyOverrides = new Map<number, number>()
  private readonly rootCache = new Map<number, PesertaRoot>()
  private readonly rootWalkActive = new Set<number>()

  constructor(database: Db = appDb()) {
    this.database = database
  }

  /** Register match rows already fetched by the caller (no query). */
  addMatches(rows: readonly Pertandingan[]): void {
    for (const row of rows) this.matchRows.set(row.id, row)
  }

  /** Load every match of a tournament (1 query) — the common bracket root set. */
  primeTournament(tournamentId: number): void {
    for (const row of this.database
      .select()
      .from(pertandingan)
      .where(eq(pertandingan.tournament_id, tournamentId))
      .all()) {
      this.matchRows.set(row.id, row)
    }
  }

  private kualifikasiPairIndex: Map<string, number> | null = null
  private eliminasiPairIndex: Map<string, number> | null = null
  private eliminasiAIndex: Map<number, number> | null = null
  private eliminasiBIndex: Map<number, number> | null = null

  /** Register kelas rows already fetched by the caller (no query). */
  addKelas(rows: readonly Kelas[]): void {
    for (const row of rows) this.kelasRows.set(row.id, row)
  }

  /** Load every kelas of a tournament (1 query) for match/pesilat relations. */
  primeKelas(tournamentId: number): void {
    for (const row of this.database
      .select()
      .from(kelas)
      .where(eq(kelas.tournament_id, tournamentId))
      .all()) {
      this.kelasRows.set(row.id, row)
    }
  }

  /** Batch-load matches missing from the graph (missing ids are cached). */
  ensureMatches(ids: Iterable<number>): void {
    for (const chunk of chunkIds(ids)) {
      const missing = chunk.filter((id) => !this.matchRows.has(id) && !this.matchMisses.has(id))
      if (missing.length === 0) continue
      const found = new Set<number>()
      for (const row of this.database.select().from(pertandingan).where(inArray(pertandingan.id, missing)).all()) {
        this.matchRows.set(row.id, row)
        found.add(row.id)
      }
      for (const id of missing) if (!found.has(id)) this.matchMisses.add(id)
    }
  }

  /** Follow `eliminasi` feeders until every reachable match is in the graph. */
  ensureClosure(seedIds: Iterable<number>): void {
    const seeds = [...seedIds]
    this.ensureMatches(seeds)
    const visited = new Set<number>()
    let frontier = new Set<number>(seeds)
    while (frontier.size > 0) {
      const pending = [...frontier].filter((id) => !visited.has(id))
      for (const id of pending) visited.add(id)
      if (pending.length === 0) break
      this.ensureChildren(pending)
      const next = new Set<number>()
      for (const id of pending) {
        const child = this.eliminasiRows.get(id)
        if (!child) continue
        for (const feeder of [child.pemenang_a_id, child.pemenang_b_id]) {
          if (!this.matchRows.has(feeder)) next.add(feeder)
        }
      }
      if (next.size > 0) this.ensureMatches(next)
      frontier = next
    }
  }

  /** Batch-load `kualifikasi` / `eliminasi` child rows for match ids. */
  ensureChildren(ids: Iterable<number>): void {
    const unique = [...new Set(ids)]
    const missingKualifikasi = unique.filter((id) => !this.kualifikasiRows.has(id))
    if (missingKualifikasi.length > 0) {
      for (const chunk of chunkIds(missingKualifikasi)) {
        for (const row of this.database
          .select()
          .from(kualifikasi)
          .where(inArray(kualifikasi.pertandingan_id, chunk))
          .all()) {
          this.kualifikasiRows.set(row.pertandingan_id, row)
        }
      }
      for (const id of missingKualifikasi) if (!this.kualifikasiRows.has(id)) this.kualifikasiRows.set(id, null)
      this.kualifikasiPairIndex = null
    }
    const missingEliminasi = unique.filter((id) => !this.eliminasiRows.has(id))
    if (missingEliminasi.length > 0) {
      for (const chunk of chunkIds(missingEliminasi)) {
        for (const row of this.database
          .select()
          .from(eliminasi)
          .where(inArray(eliminasi.pertandingan_id, chunk))
          .all()) {
          this.eliminasiRows.set(row.pertandingan_id, row)
        }
      }
      for (const id of missingEliminasi) if (!this.eliminasiRows.has(id)) this.eliminasiRows.set(id, null)
      this.eliminasiPairIndex = null
      this.eliminasiAIndex = null
      this.eliminasiBIndex = null
    }
  }

  /**
   * Batch-load participant relations for every `kualifikasi` row known to the
   * graph (both sides — the winner walk may pick either).
   */
  preloadParticipants(): void {
    const ids: number[] = []
    for (const child of this.kualifikasiRows.values()) {
      if (!child) continue
      if (child.merah_id !== null) ids.push(child.merah_id)
      if (child.biru_id !== null) ids.push(child.biru_id)
    }
    this.ensureRelations(ids)
  }

  /** Batch-load pesilat relations (pesilat + kelas + kontingen + legacy_ref). */
  ensureRelations(ids: Iterable<number>): void {
    const pending = [...new Set(ids)].filter((id) => !this.relationRows.has(id))
    if (pending.length === 0) return
    const { rows, legacyTournament } = loadPesilatRelations(pending, this.database)
    for (const [id, row] of rows) {
      this.relationRows.set(id, row)
      if (!row) continue
      if (row.kelas) this.kelasRows.set(row.kelas.id, row.kelas)
    }
    for (const [id, value] of legacyTournament) this.legacyOverrides.set(id, value)
  }

  private childPairKey(a: number | null, b: number | null): string {
    return `${a ?? 'null'}:${b ?? 'null'}`
  }

  /**
   * Build the bracket-info reverse indexes from the child rows already loaded.
   * Rows are visited in ascending id, and the first row wins — exactly what the
   * legacy un-ordered `query().where({...}).first()` (rowid scan) returned.
   */
  private buildChildIndexes(): void {
    if (!this.kualifikasiPairIndex) {
      const index = new Map<string, number>()
      const rows = [...this.kualifikasiRows.values()]
        .filter((row): row is Kualifikasi => row !== null)
        .sort((a, b) => a.id - b.id)
      for (const row of rows) {
        const key = this.childPairKey(row.merah_id, row.biru_id)
        if (!index.has(key)) index.set(key, row.pertandingan_id)
      }
      this.kualifikasiPairIndex = index
    }
    if (!this.eliminasiPairIndex || !this.eliminasiAIndex || !this.eliminasiBIndex) {
      const pair = new Map<string, number>()
      const byA = new Map<number, number>()
      const byB = new Map<number, number>()
      const rows = [...this.eliminasiRows.values()]
        .filter((row): row is Eliminasi => row !== null)
        .sort((a, b) => a.id - b.id)
      for (const row of rows) {
        const key = this.childPairKey(row.pemenang_a_id, row.pemenang_b_id)
        if (!pair.has(key)) pair.set(key, row.pertandingan_id)
        if (!byA.has(row.pemenang_a_id)) byA.set(row.pemenang_a_id, row.pertandingan_id)
        if (!byB.has(row.pemenang_b_id)) byB.set(row.pemenang_b_id, row.pertandingan_id)
      }
      this.eliminasiPairIndex = pair
      this.eliminasiAIndex = byA
      this.eliminasiBIndex = byB
    }
  }

  /**
   * `Kualifikasi.query().where({merah_id, biru_id})` (NULL-aware), resolved from
   * the primed child rows. Returns the child match id or undefined.
   */
  kualifikasiIdByPair(merahId: number | null, biruId: number | null): number | undefined {
    this.buildChildIndexes()
    return this.kualifikasiPairIndex!.get(this.childPairKey(merahId, biruId))
  }

  /** `Eliminasi.query().where({pemenang_a_id, pemenang_b_id})` (NULL-aware). */
  eliminasiIdByPair(feederA: number | null, feederB: number | null): number | undefined {
    if (feederA === null && feederB === null) return undefined
    this.buildChildIndexes()
    return this.eliminasiPairIndex!.get(this.childPairKey(feederA, feederB))
  }

  /** `Eliminasi.query().where({pemenang_a_id|pemenang_b_id: feederId})`. */
  eliminasiIdByFeeder(side: 'a' | 'b', feederId: number): number | undefined {
    this.buildChildIndexes()
    return side === 'a'
      ? this.eliminasiAIndex!.get(feederId)
      : this.eliminasiBIndex!.get(feederId)
  }

  /** Ids currently in the graph (used to prime child rows after a bulk load). */
  matchIds(): number[] {
    return [...this.matchRows.keys()]
  }

  /** Match row (undefined when it does not exist) — mirrors `findPertandingan`. */
  match(id: number): Pertandingan | undefined {
    if (!this.matchRows.has(id) && !this.matchMisses.has(id)) this.ensureMatches([id])
    return this.matchRows.get(id)
  }

  /** `listKualifikasi(pertandingan_id)` — undefined when absent. */
  kualifikasiFor(pertandinganId: number): Kualifikasi | undefined {
    if (!this.kualifikasiRows.has(pertandinganId)) this.ensureChildren([pertandinganId])
    return this.kualifikasiRows.get(pertandinganId) ?? undefined
  }

  /** `listEliminasi(pertandingan_id)` — undefined when absent. */
  eliminasiFor(pertandinganId: number): Eliminasi | undefined {
    if (!this.eliminasiRows.has(pertandinganId)) this.ensureChildren([pertandinganId])
    return this.eliminasiRows.get(pertandinganId) ?? undefined
  }

  /** `findKelas(id)` — null when absent. */
  kelasFor(id: number): Kelas | null {
    if (!this.kelasRows.has(id)) {
      const loaded = loadKelasMap([id], this.database).get(id) ?? null
      this.kelasRows.set(id, loaded)
    }
    return this.kelasRows.get(id) ?? null
  }

  /** `findPesilatWithRelations(id)` — null when absent. */
  pesertaFor(id: number): PesilatRelationRow | null {
    if (!this.relationRows.has(id)) this.ensureRelations([id])
    return this.relationRows.get(id) ?? null
  }

  /** Exact `findRootPertandingan(id)` with in-memory recursion. */
  resolveRoot(pertandinganId: number): PesertaRoot {
    if (this.rootCache.has(pertandinganId)) return this.rootCache.get(pertandinganId)!
    // Guard against a hand-edited feeder cycle: resolve to null, never loop.
    if (this.rootWalkActive.has(pertandinganId)) return null
    this.rootWalkActive.add(pertandinganId)
    let result: PesertaRoot = null
    try {
      const match = this.match(pertandinganId)
      if (match) {
        if (match.jenis === 'ELIMINASI') {
          const child = this.eliminasiFor(match.id)
          if (child) {
            if (match.pemenang === 'MERAH') result = this.resolveRoot(child.pemenang_a_id)
            else if (match.pemenang === 'BIRU') result = this.resolveRoot(child.pemenang_b_id)
          }
        } else {
          const child = this.kualifikasiFor(match.id)
          if (child) {
            if (child.merah_id === null && child.biru_id === null) result = { isBye: true }
            else if (match.pemenang === 'MERAH') {
              result = child.merah_id === null ? null : this.pesertaFor(child.merah_id)
            } else if (match.pemenang === 'BIRU') {
              result = child.biru_id === null ? null : this.pesertaFor(child.biru_id)
            }
          }
        }
      }
    } finally {
      this.rootWalkActive.delete(pertandinganId)
    }
    this.rootCache.set(pertandinganId, result)
    return result
  }

  /**
   * `pesilatSnapshot` for a graph relation row. The override map is complete for
   * every kontingen row this graph loaded (absent key = no `legacy_ref` row), so
   * this is query-free once participants are preloaded.
   */
  snapshot(row: PesilatRelationRow): PesilatSnapshot {
    return pesilatSnapshot(row, this.database, this.legacyOverrides)
  }
}
