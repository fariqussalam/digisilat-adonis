/**
 * Tournament logo storage for the typed API.
 *
 * The legacy handler used Adonis `request.file(name, { types: ['image'],
 * size: '10mb' })` and stored `<12-char short-uuid>-<client filename>` under
 * `public/uploads`. This module keeps the same URL shape and limits, with two
 * deliberate safety changes:
 *
 *   - the client filename goes through `basename()` and a character allow-list,
 *     so a crafted name (`../../.env`) cannot escape `public/uploads`,
 *   - an invalid type/size is a `422 VALIDATION` field error instead of a
 *     silent `null` (a new API can report the real problem; the legacy route is
 *     untouched for old callers).
 *
 * The file is fully written before the database is updated. A failed DB write
 * therefore leaves an orphan file but the old logo URL still points at the old
 * (still present) file — the plan's "keep the old file until replacement
 * succeeds" requirement.
 */
import { mkdirSync } from 'node:fs'
import { basename, join, sep } from 'node:path'
import { ApiError } from '../../api/errors'
import { config } from '../../config'
import { shortUuid } from '../../domain/uploads'

const LOGO_MAX_BYTES = config.limits.fileMaxBytes

/** Is this an image part the legacy `<input type=file>` would have accepted? */
export function isImageLogo(file: File): boolean {
  return file.type.toLowerCase().startsWith('image/')
}

/** Throw the shared VALIDATION error for a bad logo part. */
export function assertValidLogo(file: File, field: string): void {
  if (!isImageLogo(file)) {
    throw new ApiError('VALIDATION', 'Berkas logo harus berupa gambar.', 422, {
      [field]: ['Berkas logo harus berupa gambar.'],
    })
  }
  if (file.size > LOGO_MAX_BYTES) {
    throw new ApiError('VALIDATION', 'Ukuran logo maksimal 10 MB.', 422, {
      [field]: ['Ukuran logo maksimal 10 MB.'],
    })
  }
}

/** Strip directories and unsafe characters; keep the name recognisable. */
export function sanitizeLogoFileName(name: string): string {
  const safe = basename(name)
    .replace(/[^\w.\- ]+/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(-120)
  return safe === '' ? 'logo' : safe
}

/** Write the image and return the public URL stored in `logo_1`/`logo_2`. */
export async function storeTournamentLogo(
  file: File,
  directory: string = config.paths.uploads,
): Promise<string> {
  const fileName = `${shortUuid(12)}-${sanitizeLogoFileName(file.name)}`
  const destination = join(directory, fileName)
  // Defence in depth: basename() already removes separators.
  if (!destination.startsWith(directory + sep)) {
    throw new ApiError('VALIDATION', 'Nama berkas logo tidak valid.', 422, {
      logo: ['Nama berkas logo tidak valid.'],
    })
  }

  try {
    mkdirSync(directory, { recursive: true })
    await Bun.write(destination, file)
  } catch (error) {
    console.error('[api] failed to store tournament logo:', error)
    throw new ApiError('INTERNAL', 'Gagal menyimpan logo.')
  }

  return `/uploads/${fileName}`
}
