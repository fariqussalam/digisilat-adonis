/**
 * Parse the `PATCH /api/tournaments/:id` JSON body.
 *
 * Logo upload is frozen until the Rust FS integration (docs/PLAN.md), so only
 * the text fields are accepted; `logo_1`/`logo_2` stay as stored.
 */
import { updateTournamentBodySchema } from '../../../shared/tournament'
import { ApiError } from '../errors'
import { zodFieldErrors } from '../http'
import type { UpdateTournamentRecordInput } from './service'

export function parseTournamentUpdate(body: unknown): UpdateTournamentRecordInput {
  const parsed = updateTournamentBodySchema.safeParse(body ?? {})
  if (!parsed.success) {
    throw new ApiError('VALIDATION', 'Data permintaan tidak valid.', 422, zodFieldErrors(parsed.error))
  }
  return parsed.data
}
