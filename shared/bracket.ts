import { singleElimination } from '@react-brackets/core'

/** Draw numbers are the seeds. All consumers must use this exact order. */
export function drawStage(count: number, labels?: ReadonlyMap<number, string>) {
  const stage = singleElimination(Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    name: labels?.get(i + 1) ?? 'Undian:' + (i + 1),
  })))
  for (const [i, round] of stage.groups[0]!.rounds.entries()) {
    round.name = 'Ronde ' + (i + 1)
  }
  return stage
}
