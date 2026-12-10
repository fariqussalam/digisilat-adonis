/**
 * Request body parsing — a faithful, deliberately small port of the Adonis 4
 * BodyParser setup this app used:
 *
 * | Legacy (`config/bodyParser.js`)                      | Here                          |
 * |------------------------------------------------------|-------------------------------|
 * | urlencoded forms (`co-body`/`qs`): repeated + `x[]` fields become arrays | same |
 * | multipart (`multiparty`): 20 MB total                 | `request.formData()`, 20 MB   |
 * | files: `request.file(name, {types, size})`            | `UploadedFile` + `ctx.file()` |
 * | `ConvertEmptyStringsToNull`: top-level `''` -> `null` | `convertEmptyStringsToNull`   |
 *
 * `ctx.file()` enforces the per-controller legacy limits (10 MB, `image/*`);
 * the global 20 MB body limit is enforced here and by `Bun.serve`'s
 * `maxRequestBodySize`.
 */
import { mkdirSync } from 'node:fs'
import { extname, join } from 'node:path'
import { config } from '../config'
import { badRequest, payloadTooLarge } from './errors'

export type FormScalar = string | null
export type FormValue = FormScalar | FormScalar[]
export type FormValues = Record<string, FormValue>

/** A file uploaded through a multipart form (Adonis `request.file()` shape). */
export interface UploadedFile {
  /** Form field name (`logo_1`, `logo_2`). */
  readonly field: string
  /** Client-supplied filename (legacy stores it verbatim after a uuid prefix). */
  readonly clientName: string
  /** Client-declared MIME type. */
  readonly type: string
  readonly size: number
  /** The underlying Web `File` (streaming/arrayBuffer access). */
  readonly file: File
  arrayBuffer(): Promise<ArrayBuffer>
  stream(): ReadableStream<Uint8Array>
  /** Write to `directory/name` (creates the directory) and return the path. */
  move(directory: string, name?: string): Promise<string>
}

export interface ParsedBody {
  /** Marker so Elysia-produced bodies can be told apart from our parsed body. */
  readonly __digisilatParsed: true
  /** Normalised values: top-level `''` has become `null`. */
  readonly body: FormValues
  /** Values exactly as parsed (CSRF reads `_csrf` here, before normalisation). */
  readonly rawBody: FormValues
  readonly files: Record<string, UploadedFile[]>
}

export function isParsedBody(value: unknown): value is ParsedBody {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { __digisilatParsed?: unknown }).__digisilatParsed === true
  )
}

/**
 * `qs`-style key handling used by Adonis' form parser: `nama[]=a&nama[]=b`
 * becomes `nama: ['a','b']` (the bulk-peserta forms rely on this) and repeated
 * plain keys also collect into an array.
 */
function addValue(target: FormValues, rawKey: string, value: string): void {
  const bracket = /^(.*)\[\]$/.exec(rawKey)
  const key = bracket ? bracket[1] : rawKey

  const previous = target[key]
  if (bracket) {
    if (Array.isArray(previous)) previous.push(value)
    else if (previous === undefined || previous === null) target[key] = [value]
    else target[key] = [previous, value]
    return
  }

  if (previous === undefined) target[key] = value
  else if (Array.isArray(previous)) previous.push(value)
  else target[key] = [previous, value]
}

/** Build normalised form values from `URLSearchParams` or multipart `FormData`. */
export function formValuesFrom(
  source: URLSearchParams | FormData,
): { values: FormValues; files: Record<string, UploadedFile[]> } {
  const values: FormValues = {}
  const files: Record<string, UploadedFile[]> = {}

  for (const [key, value] of source.entries()) {
    if (typeof value === 'string') {
      addValue(values, key, value)
    } else {
      const file = toUploadedFile(key, value)
      const list = files[key]
      if (list) list.push(file)
      else files[key] = [file]
    }
  }

  return { values, files }
}

/** Explicit record -> values helper (also used by tests for JSON bodies). */
export function formValuesFromRecord(record: Record<string, unknown>): FormValues {
  const values: FormValues = {}
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') addValue(values, key, value)
    else if (value === null) values[key] = null
    else if (Array.isArray(value)) {
      const scalars = value.filter((item): item is string => typeof item === 'string')
      values[key] = scalars
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      values[key] = String(value)
    }
    // Objects are ignored: no legacy controller reads nested bodies.
  }
  return values
}

/**
 * `App/Middleware/ConvertEmptyStringsToNull` parity: only top-level string
 * values are rewritten; arrays are left untouched (the legacy `_.each` compared
 * the value with `''`).
 */
export function convertEmptyStringsToNull(values: FormValues): FormValues {
  const normalised: FormValues = {}
  for (const [key, value] of Object.entries(values)) {
    normalised[key] = Array.isArray(value) ? value : value === '' ? null : value
  }
  return normalised
}

export function toUploadedFile(field: string, file: File): UploadedFile {
  return {
    field,
    clientName: file.name,
    type: file.type,
    size: file.size,
    file,
    arrayBuffer: () => file.arrayBuffer(),
    stream: () => file.stream(),
    async move(directory: string, name?: string) {
      mkdirSync(directory, { recursive: true })
      const destination = join(directory, name ?? file.name)
      await Bun.write(destination, file)
      return destination
    },
  }
}

export interface FileOptions {
  /**
   * Allowed MIME categories/types (legacy `request.file(name, {types: ['image']})`).
   * A bare category matches `type/*`; a value containing `/` must match exactly
   * (or as a prefix); anything else matches the filename extension.
   */
  types?: string[]
  /** Max bytes (default 10 MB, legacy `size: '10mb'`). */
  size?: number
}

/** Validation behind `ctx.file()`: null when missing or invalid, like Adonis. */
export function selectFile(
  files: Record<string, UploadedFile[]>,
  name: string,
  options: FileOptions = {},
): UploadedFile | null {
  const candidates = files[name]
  if (!candidates || candidates.length === 0) return null

  const maxSize = options.size ?? config.limits.fileMaxBytes
  const allowed = options.types

  for (const candidate of candidates) {
    if (candidate.size > maxSize) continue
    if (allowed && allowed.length > 0 && !matchesType(candidate, allowed)) continue
    return candidate
  }
  return null
}

function matchesType(file: UploadedFile, allowed: string[]): boolean {
  const mime = file.type.toLowerCase()
  const category = mime.split('/')[0]

  for (const rule of allowed) {
    const expected = rule.toLowerCase().trim()
    if (!expected) continue
    if (expected.includes('/')) {
      if (mime === expected || mime.startsWith(`${expected}/`)) return true
      continue
    }
    if (category === expected) return true
    if (extname(file.clientName).toLowerCase() === `.${expected}`) return true
  }
  return false
}

const BODY_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * Elysia `onParse` implementation. Returns the parsed body that the dispatcher
 * turns into `ctx.body` / `ctx.form` / `ctx.files`; `undefined` for body-less
 * methods so Elysia leaves `body` unset (and skips its default parsers).
 */
export async function parseRequestBody(
  request: Request,
  contentTypeHeader: string | undefined,
): Promise<ParsedBody | undefined> {
  const method = request.method.toUpperCase()
  if (!BODY_METHODS.has(method)) return undefined

  assertBodySize(request)

  const contentType = (contentTypeHeader || request.headers.get('content-type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase()

  if (contentType === 'application/x-www-form-urlencoded') {
    const text = await request.text()
    assertByteLength(text)
    const { values, files } = formValuesFrom(new URLSearchParams(text))
    return parsed(values, files)
  }

  if (contentType === 'multipart/form-data') {
    let data: FormData
    try {
      data = await request.formData()
    } catch (error) {
      throw badRequest('Malformed multipart body', errorMessage(error))
    }
    const { values, files } = formValuesFrom(data)
    return parsed(values, files)
  }

  if (contentType === 'application/json') {
    const text = await request.text()
    assertByteLength(text)
    let decoded: unknown
    try {
      decoded = text === '' ? {} : JSON.parse(text)
    } catch (error) {
      throw badRequest('Invalid JSON body', errorMessage(error))
    }
    const record =
      typeof decoded === 'object' && decoded !== null && !Array.isArray(decoded)
        ? (decoded as Record<string, unknown>)
        : {}
    return parsed(formValuesFromRecord(record), {})
  }

  if (contentType.startsWith('text/')) {
    // Legacy raw body parsing: no controller reads it; keep the text as a
    // single field so handlers can opt in without breaking the context shape.
    const text = await request.text()
    assertByteLength(text)
    return parsed(text === '' ? {} : { raw: text }, {})
  }

  // Unknown content type (or a body-less POST): expose empty values; do not let
  // Elysia's default parser guess a shape the legacy app never produced.
  return parsed({}, {})
}

function parsed(rawBody: FormValues, files: Record<string, UploadedFile[]>): ParsedBody {
  return {
    __digisilatParsed: true,
    body: convertEmptyStringsToNull(rawBody),
    rawBody,
    files,
  }
}

function assertBodySize(request: Request): void {
  const header = request.headers.get('content-length')
  if (!header) return
  const length = Number(header)
  if (Number.isFinite(length) && length > config.limits.bodyMaxBytes) {
    throw payloadTooLarge(
      'Payload Too Large',
      `body is ${length} bytes, limit is ${config.limits.bodyMaxBytes}`,
    )
  }
}

function assertByteLength(text: string): void {
  const length = new TextEncoder().encode(text).byteLength
  if (length > config.limits.bodyMaxBytes) {
    throw payloadTooLarge(
      'Payload Too Large',
      `body is ${length} bytes, limit is ${config.limits.bodyMaxBytes}`,
    )
  }
}

function errorMessage(error: unknown): string | undefined {
  return error instanceof Error ? error.message : undefined
}
