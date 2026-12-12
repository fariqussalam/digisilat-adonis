/**
 * Parse the two accepted `PATCH /api/tournaments/:id` bodies.
 *
 * JSON: exactly the shared `updateTournamentBodySchema` (strict text fields).
 * Multipart: the same text fields plus explicit logo intent:
 *
 *   logo_1=<file>          replace slot 1
 *   remove_logo_1=1        remove slot 1
 *   (neither)              keep slot 1
 *
 * The two intents are mutually exclusive; sending both is a field error rather
 * than a guess. Files are validated before anything is written, then written
 * before the database update (see `uploads.ts`).
 */
import { updateTournamentBodySchema } from '../../../shared/tournament'
import { ApiError } from '../../api/errors'
import { zodFieldErrors } from '../http'
import type { UpdateTournamentRecordInput } from './service'
import { assertValidLogo, storeTournamentLogo } from './uploads'

const TEXT_FIELDS = ['nama', 'tempat', 'waktu'] as const
const LOGO_FIELDS = ['logo_1', 'logo_2'] as const

export interface ParseUpdateOptions {
  /** Test/dev override for `public/uploads` (never point tests at real files). */
  readonly uploadsDirectory?: string
}

export async function parseTournamentUpdate(
  body: unknown,
  contentType: string,
  options: ParseUpdateOptions = {},
): Promise<UpdateTournamentRecordInput> {
  if (contentType.toLowerCase().includes('multipart/form-data')) {
    return parseMultipartUpdate(body, options)
  }
  return parseJsonUpdate(body)
}

function parseJsonUpdate(body: unknown): UpdateTournamentRecordInput {
  const parsed = updateTournamentBodySchema.safeParse(body ?? {})
  if (!parsed.success) {
    throw new ApiError(
      'VALIDATION',
      'Data permintaan tidak valid.',
      422,
      zodFieldErrors(parsed.error),
    )
  }
  return parsed.data
}

async function parseMultipartUpdate(
  body: unknown,
  options: ParseUpdateOptions,
): Promise<UpdateTournamentRecordInput> {
  const form = (body ?? {}) as Record<string, unknown>
  const text: Record<string, string> = {}
  for (const field of TEXT_FIELDS) {
    const value = form[field]
    if (typeof value === 'string') text[field] = value
  }

  const parsed = updateTournamentBodySchema.safeParse(text)
  if (!parsed.success) {
    throw new ApiError(
      'VALIDATION',
      'Data permintaan tidak valid.',
      422,
      zodFieldErrors(parsed.error),
    )
  }

  // Validate every logo intent before writing anything.
  const replacements: Partial<Record<(typeof LOGO_FIELDS)[number], File>> = {}
  const removals = new Set<(typeof LOGO_FIELDS)[number]>()

  for (const field of LOGO_FIELDS) {
    const value = form[field]
    const file = isUsableFile(value) ? value : undefined
    const remove = isTruthyFlag(form[`remove_${field}`])

    if (file && remove) {
      throw new ApiError('VALIDATION', 'Pilih ganti atau hapus logo, bukan keduanya.', 422, {
        [field]: ['Pilih ganti atau hapus logo, bukan keduanya.'],
      })
    }
    if (file) {
      assertValidLogo(file, field)
      replacements[field] = file
    } else if (remove) {
      removals.add(field)
    }
  }

  const input: UpdateTournamentRecordInput = { ...parsed.data }
  for (const field of LOGO_FIELDS) {
    const replacement = replacements[field]
    if (replacement) input[field] = await storeTournamentLogo(replacement, options.uploadsDirectory)
    else if (removals.has(field)) input[field] = null
  }
  return input
}

function isUsableFile(value: unknown): value is File {
  return typeof File !== 'undefined' && value instanceof File && value.size > 0
}

function isTruthyFlag(value: unknown): boolean {
  return value === true || value === '1' || value === 'true' || value === 'on'
}
