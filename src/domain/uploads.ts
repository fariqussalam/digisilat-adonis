/**
 * Upload port — `TournamentService.uploadImage` (legacy
 * `app/Services/TournamentService.js:43-66`).
 *
 * Legacy contract preserved exactly:
 *  - `request.file(name, {types: ['image'], size: '10mb'})` selects the upload
 *    (image MIME only, 10 MB max; anything else behaves as "no file"),
 *  - the stored filename is `<12-char short-uuid>-<original client filename>`
 *    (`short-uuid` default alphabet, UUID v4, compressed, first 12 chars),
 *  - the file is written under `public/uploads` with `overwrite: true`,
 *  - the returned value is the public URL `'/uploads/<fileName>'` (returned
 *    verbatim; the legacy controller stored it in `tournament.logo_1/2`).
 *
 * The only deliberate difference is *where* the byte move happens: the HTTP
 * core exposes `ctx.file(...).move(...)`, which this module wraps instead of
 * `multiparty`.
 */
import { randomInt } from 'node:crypto'
import { config } from '../config'
import type { FileOptions, UploadedFile } from '../http/body'

/**
 * `short-uuid` default alphabet (58 characters; no `0`, `O`, `I`, `l`).
 * Matching it keeps generated names indistinguishable from legacy uploads.
 */
export const SHORT_UUID_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

/** `short().new().substring(0, 12)` equivalent: 12 chars, cryptographically random. */
export function shortUuid(length = 12): string {
  let id = ''
  for (let i = 0; i < length; i++) {
    id += SHORT_UUID_ALPHABET[randomInt(SHORT_UUID_ALPHABET.length)]
  }
  return id
}

/** Legacy `request.file(name, {types: ['image'], size: '10mb'})` shape. */
export interface FileSource {
  file(name: string, options?: FileOptions): UploadedFile | null
}

/**
 * Move an already-selected upload into `public/uploads` and return its public
 * URL, or `null` when there is no file (legacy returned `null` for both "no
 * file" and "move failed").
 */
export async function storeUploadedImage(
  image: UploadedFile | null,
  directory: string = config.paths.uploads,
): Promise<string | null> {
  if (!image) return null

  const fileName = `${shortUuid(12)}-${image.clientName}`
  try {
    await image.move(directory, fileName)
  } catch (error) {
    // Legacy: `console.log(image.error())` and return null — the update still
    // proceeds with a null logo instead of a 500 (audit 01 §10.2).
    console.warn(`[uploads] could not store ${image.field}:`, error)
    return null
  }
  return `/uploads/${fileName}`
}

/**
 * `TournamentService.uploadImage(name, request)`: select + store in one call,
 * exactly as the legacy controller invoked it.
 */
export async function uploadImage(field: string, source: FileSource): Promise<string | null> {
  const image = source.file(field, {
    types: ['image'],
    size: config.limits.fileMaxBytes,
  })
  return storeUploadedImage(image)
}
