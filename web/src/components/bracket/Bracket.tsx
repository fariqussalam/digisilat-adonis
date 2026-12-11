/**
 * React replacement for `jquery.bracket` on `/undian/tanding` and
 * `/undian/bagan`.
 *
 * Rendering is plain JSX + CSS (`bracket.css`), keeping the plugin's class
 * names and byes/TBD semantics. No jQuery, underscore or mustache remains: the
 * template JSON, the `"Undian:<n>"` -> `"<nama> | <kontingen>"` mapping and the
 * round progression all live in `bracketData.ts`.
 *
 * A missing template/size or an inconsistent draw renders an inline
 * `alert-danger` instead of the legacy JavaScript crash.
 */
import type { BracketTemplate, BracketTemplateEntry } from '@shared/undian'
import {
  BracketDataError,
  buildBracketRounds,
  type BracketMatch,
  type BracketParticipant,
  type BracketRound,
} from './bracketData'
import './bracket.css'

export interface BracketProps {
  /** `brackets[<jumlahPeserta>]` from the parsed `TEMPLATE_BAGAN` setting. */
  entry: BracketTemplateEntry | null | undefined
  /** Draw rows; `"Undian:n"` sides resolve to their names. */
  peserta?: readonly BracketParticipant[]
  /** Legacy `teamWidth` (300 on the tanding page, 200 in the gallery). */
  teamWidth?: number
  ariaLabel?: string
}

function MatchView({ match, teamWidth }: { match: BracketMatch; teamWidth: number }) {
  return (
    <div className="match">
      <div className="teamContainer">
        {match.teams.map((team, index) => (
          <div
            key={index}
            className={team.empty ? 'team na' : 'team'}
            style={{ width: `${teamWidth}px` }}
          >
            <div className="label" style={{ width: `${teamWidth}px` }} title={team.text}>
              {team.text}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Split a round into the feeder pairs a next-round match consumes. */
function roundGroups(round: BracketRound, isFinal: boolean): readonly BracketMatch[][] {
  if (isFinal) return round.matches.map((match) => [match])
  const groups: BracketMatch[][] = []
  for (let index = 0; index < round.matches.length; index += 2) {
    groups.push(round.matches.slice(index, index + 2))
  }
  return groups
}

export function Bracket({ entry, peserta = [], teamWidth = 300, ariaLabel }: BracketProps) {
  let rounds: readonly BracketRound[]
  try {
    rounds = buildBracketRounds(entry, peserta)
  } catch (error) {
    const message =
      error instanceof BracketDataError ? error.message : 'Bagan tidak dapat ditampilkan.'
    return (
      <div className="alert alert-danger mb-0" role="alert">
        {message}
      </div>
    )
  }

  return (
    <div className="jQBracket" role="img" aria-label={ariaLabel ?? 'Bagan pertandingan'}>
      <div className="bracket">
        {rounds.map((round, roundIndex) => {
          const isFinal = roundIndex === rounds.length - 1
          return (
            <div key={roundIndex} className={isFinal ? 'round final' : 'round'}>
              {roundGroups(round, isFinal).map((group, groupIndex) => (
                <div key={groupIndex} className={group.length === 2 ? 'pair' : 'single'}>
                  {group.map((match, matchIndex) => (
                    <MatchView key={matchIndex} match={match} teamWidth={teamWidth} />
                  ))}
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}

export interface BracketGalleryProps {
  template: BracketTemplate
  /** Legacy loop bounds (`i = 2; i <= 50; i++`). */
  from?: number
  to?: number
  teamWidth?: number
}

/**
 * `/undian/bagan` gallery: one labelled bracket per template size.
 * A missing size is skipped, exactly like the legacy `if (bracketData)`.
 */
export function BracketGallery({
  template,
  from = 2,
  to = 50,
  teamWidth = 200,
}: BracketGalleryProps) {
  const sizes: number[] = []
  for (let size = from; size <= to; size += 1) sizes.push(size)

  return (
    <>
      {sizes.map((size) => {
        const entry = template.brackets[String(size)]
        return (
          <div key={size}>
            <div className="row mb-1 mt-1 js-bracket-name" style={{ width: '100%' }}>
              {`Bracket ${size} : `}
            </div>
            {entry ? (
              <div className="js-bracket" data-jumlah={size}>
                <Bracket entry={entry} teamWidth={teamWidth} ariaLabel={`Bracket ${size}`} />
              </div>
            ) : null}
          </div>
        )
      })}
    </>
  )
}
