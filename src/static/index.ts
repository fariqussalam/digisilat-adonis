/**
 * Static file serving for the frozen `public/` tree — same URLs, same content
 * types and the same caching contract as Adonis' `Static` middleware
 * (docs/audit/07-assets-io-ops.md §6.1).
 *
 * Preserved behaviour:
 * - exact file map, **no** extension fallback (`static.extensions: false`), so
 *   `/css/app` is a 404;
 * - dotfiles are ignored (`dotfiles: 'ignore'`, `/lib/odometer-master/.gitignore`
 *   stays 404);
 * - path-traversal guards (`..`, NUL, backslash, encoded separators);
 * - `/uploads/<file>` is served from `config.paths.uploads` (legacy
 *   `public/uploads`);
 * - `/favicon.ico` is a 404: the file never existed at the public root
 *   (layout `pertandingan.edge:9-10` references it and got a 404 in legacy);
 * - Content-Type comes from `mime@1.4.1` — the exact version legacy `send`
 *   0.16.2 used — so `.js` is `application/javascript` (not Bun's
 *   `text/javascript`) and text types carry `; charset=utf-8`;
 * - `ETag: W/"<size-hex>-<mtime-hex>"`, `Last-Modified`,
 *   `Cache-Control: public, max-age=0` and `If-None-Match` → 304;
 * - `HEAD` returns the headers with no body.
 *
 * Static runs **before** the route table, exactly like Adonis' server middleware,
 * so a real file always wins over a same-named route.
 */
import { createRequire } from 'node:module'
import { existsSync, statSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { config } from '../config'

const require = createRequire(import.meta.url)
/* eslint-disable @typescript-eslint/no-var-requires */
// `mime@1.4.1` is CommonJS and has no type declarations.
const mime = require('mime') as {
  lookup(path: string, fallback?: string): string
  charsets: { lookup(mimeType: string, fallback?: string): string | undefined }
}
/* eslint-enable @typescript-eslint/no-var-requires */

const CACHE_CONTROL = 'public, max-age=0'

export interface StaticFile {
  /** Absolute path that will be read. */
  readonly filePath: string
  /** Root the request was resolved against (`public/` or `public/uploads`). */
  readonly root: string
}

/** Content-Type exactly as legacy `send` + `mime@1.4.1` emitted. */
export function contentTypeFor(filePath: string): string {
  const type = mime.lookup(filePath)
  const charset = mime.charsets.lookup(type)
  return charset ? `${type}; charset=${charset.toLowerCase()}` : type
}

/**
 * Map a URL pathname to an on-disk file, or `null` when the path is not
 * eligible (dotfile, traversal attempt, directory, missing file, `/favicon.ico`).
 * Exported for the static unit tests.
 */
export function resolveStaticFile(pathname: string): StaticFile | null {
  // `/favicon.ico` must 404 like the legacy app (the file only exists under
  // `/pertandingan/favicon.ico`).
  if (pathname === '/favicon.ico') return null

  const relative = safeRelativePath(pathname)
  if (relative === null || relative === '') return null

  let root: string
  let relativeToRoot: string
  if (relative === 'uploads' || relative.startsWith('uploads/')) {
    root = config.paths.uploads
    relativeToRoot = relative.slice('uploads/'.length)
  } else {
    root = config.paths.public
    relativeToRoot = relative
  }
  if (!relativeToRoot) return null

  const filePath = resolve(root, relativeToRoot)
  if (!isInside(root, filePath)) return null

  try {
    if (!existsSync(filePath)) return null
    if (!statSync(filePath).isFile()) return null
  } catch {
    return null
  }

  return { filePath, root }
}

/** Decode + reject dangerous path shapes; returns the slash-joined relative path. */
export function safeRelativePath(pathname: string): string | null {
  // Encoded separators could smuggle an extra path segment past the segment
  // checks; the legacy middleware never needed them for the real assets.
  if (/%2f|%5c/i.test(pathname)) return null

  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    return null
  }

  if (decoded.includes('\0') || decoded.includes('\\')) return null

  const segments = decoded.split('/').filter((segment) => segment !== '')
  for (const segment of segments) {
    // `.`, `..` and dotfiles are all rejected ("dotfiles: ignore").
    if (segment === '.' || segment === '..' || segment.startsWith('.')) return null
  }

  return segments.join('/')
}

function isInside(root: string, candidate: string): boolean {
  const normalisedRoot = resolve(root)
  return candidate === normalisedRoot || candidate.startsWith(normalisedRoot + sep)
}

function makeEtag(stat: { size: number; mtime: Date }): string {
  // Same shape as legacy `send` 0.16.2 (etag + {weak:true}).
  return `W/"${stat.size.toString(16)}-${stat.mtime.getTime().toString(16)}"`
}

function etagMatches(ifNoneMatch: string, etag: string): boolean {
  if (ifNoneMatch.trim() === '*') return true
  const normalise = (value: string) => value.trim().replace(/^W\//, '')
  const expected = normalise(etag)
  return ifNoneMatch.split(',').some((candidate) => normalise(candidate) === expected)
}

/**
 * Serve a static asset, or return `null` so the caller can fall through to the
 * route table (unmatched files become the router's 404).
 */
export async function handleStatic(request: Request): Promise<Response | null> {
  const method = request.method.toUpperCase()
  if (method !== 'GET' && method !== 'HEAD') return null

  const pathname = new URL(request.url).pathname
  const resolved = resolveStaticFile(pathname)
  if (!resolved) return null

  let stat: ReturnType<typeof statSync>
  try {
    stat = statSync(resolved.filePath)
    if (!stat.isFile()) return null
  } catch {
    return null
  }

  const etag = makeEtag(stat)
  const lastModified = stat.mtime.toUTCString()
  const headers = new Headers({
    'cache-control': CACHE_CONTROL,
    etag,
    'last-modified': lastModified,
    'content-type': contentTypeFor(resolved.filePath),
    'content-length': String(stat.size),
  })

  const ifNoneMatch = request.headers.get('if-none-match')
  if (ifNoneMatch && etagMatches(ifNoneMatch, etag)) {
    const notModifiedHeaders = new Headers({
      'cache-control': CACHE_CONTROL,
      etag,
      'last-modified': lastModified,
    })
    return new Response(null, { status: 304, headers: notModifiedHeaders })
  }

  if (method === 'HEAD') {
    return new Response(null, { status: 200, headers })
  }

  return new Response(Bun.file(resolved.filePath), { status: 200, headers })
}
