/**
 * Pure bracket model for the React replacement of `jquery.bracket`.
 *
 * The legacy integration (`legacy/public/js/digisilat-admin.js:312-422`) fed
 * `brackets[<jumlah>].data.teams` straight to `$(el).bracket({init, teamWidth})`.
 * `teams` is the **first round only**: one `[sideA, sideB]` pair per match, each
 * side `"Undian:<nomor_undian>"` or `null` (a bye). The plugin synthesised the
 * later rounds and rendered:
 * - a `null` side in round 1 as **BYE**,
 * - an unresolved side in later rounds as **TBD**,
 * - a real side that gets a bye as the automatic winner of that match (so it
 *   appears in round 2 instead of TBD).
 *
 * This module reproduces that progression exactly, so byes and placeholder
 * slots match the legacy tree.
 */
import { bracketTemplateSchema, type BracketTemplateEntry } from '@shared/undian'

/** The athlete fields the bracket mapping needs (both draw screens provide them). */
export interface BracketParticipant {
  nomor_undian: number | '-'
  nama: string | null
  kontingen: { nama: string } | null
}

/** Typed failure so the component can render an inline message, not crash. */
export class BracketDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BracketDataError'
  }
}

/** One rendered team slot. `empty` drives the legacy `.team.na` style. */
export interface BracketSlot {
  /** Resolved label, or `BYE` / `TBD` for an empty branch. */
  text: string
  /** Raw resolved name (`null` when the branch is empty/unresolved). */
  name: string | null
  empty: boolean
}

export interface BracketMatch {
  teams: readonly [BracketSlot, BracketSlot]
}

export interface BracketRound {
  matches: readonly BracketMatch[]
}

/** JSON.parse + zod validation of `settings.TEMPLATE_BAGAN`. */
export function parseBracketTemplate(text: string) {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new BracketDataError('Template bagan tidak valid (JSON tidak dapat dibaca).')
  }
  const result = bracketTemplateSchema.safeParse(parsed)
  if (!result.success) {
    throw new BracketDataError('Template bagan tidak valid (struktur tidak sesuai).')
  }
  return result.data
}

/** `"Undian:<n>"` -> `"<nama> | <namaKontingen>"`, exactly like `replaceBracketData`. */
function participantLabel(peserta: BracketParticipant): string {
  return `${peserta.nama ?? ''} | ${peserta.kontingen?.nama ?? ''}`
}

function buildParticipantMap(
  peserta: readonly BracketParticipant[],
): ReadonlyMap<string, string> {
  const map = new Map<string, string>()
  for (const athlete of peserta) {
    // Legacy `getDataPeserta` skipped rows whose `data-nomor-undian` was "-".
    if (athlete.nomor_undian === '-') continue
    map.set(String(athlete.nomor_undian), participantLabel(athlete))
  }
  return map
}

function mapSide(
  side: string | null,
  participants: ReadonlyMap<string, string>,
): string | null {
  if (side === null) return null
  if (!side.includes('Undian')) return side
  const index = side.substring(side.indexOf(':') + 1)
  // Missing draw number -> empty branch (legacy crashed on `undefined` here).
  return participants.get(index) ?? null
}

function slot(value: string | null, firstRound: boolean): BracketSlot {
  if (value !== null) return { text: value, name: value, empty: false }
  return { text: firstRound ? 'BYE' : 'TBD', name: null, empty: true }
}

/** Winner propagated to the next round: automatic only through a bye. */
function winnerOf(match: BracketMatch): string | null {
  const [a, b] = match.teams
  if (a.name !== null && b.name === null) return a.name
  if (a.name === null && b.name !== null) return b.name
  return null
}

function toMatch(
  sides: readonly (string | null)[],
  firstRound: boolean,
  index: number,
): BracketMatch {
  if (sides.length !== 2) {
    throw new BracketDataError(`Bagan pertandingan ${index + 1} tidak memiliki dua peserta.`)
  }
  return {
    teams: [slot(sides[0] ?? null, firstRound), slot(sides[1] ?? null, firstRound)],
  }
}

/**
 * Turn one template entry + the draw rows into round-by-round matches.
 *
 * A template side `"Undian:n"` with no matching draw row becomes an empty
 * branch (BYE in round 1), the graceful equivalent of the legacy crash on
 * `undefined` team names (seeded draw #1 has one athlete without a number).
 *
 * @throws {BracketDataError} missing entry, non power-of-two first round, or a
 *         match without two sides.
 */
export function buildBracketRounds(
  entry: BracketTemplateEntry | null | undefined,
  peserta: readonly BracketParticipant[],
): readonly BracketRound[] {
  if (!entry) {
    throw new BracketDataError('Bagan untuk jumlah peserta ini tidak tersedia pada template.')
  }

  const teams = entry.data.teams
  if (teams.length === 0) {
    throw new BracketDataError('Template bagan tidak memiliki pertandingan.')
  }
  const slots = teams.length * 2
  if (!Number.isInteger(Math.log2(slots))) {
    throw new BracketDataError('Jumlah pertandingan bagan bukan pangkat dua.')
  }

  const participants = buildParticipantMap(peserta)
  const firstRound = teams.map((pair, index) =>
    toMatch(
      pair.map((side) => mapSide(side, participants)),
      true,
      index,
    ),
  )

  const rounds: BracketRound[] = [{ matches: firstRound }]
  let previous = firstRound
  while (previous.length > 1) {
    if (previous.length % 2 !== 0) {
      throw new BracketDataError('Jumlah pertandingan bagan tidak lengkap.')
    }
    const next: BracketMatch[] = []
    for (let index = 0; index < previous.length; index += 2) {
      next.push(
        toMatch([winnerOf(previous[index]!), winnerOf(previous[index + 1]!)], false, index / 2),
      )
    }
    rounds.push({ matches: next })
    previous = next
  }

  return rounds
}
