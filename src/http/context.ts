/**
 * The handler context — the single interface between the HTTP core and the
 * controller ports that land in later phases.
 *
 * Legacy controller actions receive `{request, response, view, params}`. The
 * port keeps the useful parts under explicit names:
 *
 * ```ts
 * registerHandler('TournamentController.index', async (ctx) => {
 *   const tournamentList = await listTournaments()
 *   return ctx.render('tournament.index', { tournamentList })
 * })
 * ```
 *
 * Handler conventions:
 * - return a `Response` (helpers below), a string (rendered HTML), or a plain
 *   descriptor `{json}`, `{redirect}`, `{html}`, `{text}`, `{render}`; `void`
 *   becomes an empty 200 like an Adonis action that returns nothing,
 * - `ctx.body`/`ctx.form` hold the **normalised** form values
 *   (`''` -> `null`, repeated/`x[]` fields -> arrays), `ctx.rawBody` the values
 *   as submitted (CSRF middleware uses it), `ctx.files` the multipart uploads,
 * - `ctx.activeTournament` is the current `tournament` row or `null`; handlers
 *   must not assume it exists (legacy crashed, see plan §6 deviation 7),
 * - `ctx.render()` injects the legacy globals: `activeTournament`, `csrfToken`,
 *   `csrfField()`, `url`, and an empty `flash` object (the legacy app never
 *   wrote flash messages).
 */
import { config } from '../config'
import { routeUrl, type RouteParams } from '../routes'
import type { RouteDef } from '../routes/manifest'
import { contentTypeFor } from '../static/index'
import { renderView } from '../views/index'
import {
  formValuesFrom,
  selectFile,
  type FileOptions,
  type FormValue,
  type FormValues,
  type ParsedBody,
  type UploadedFile,
} from './body'
import { serializeCookie, type SetCookieOptions } from './cookies'
import {
  htmlResponse,
  jsonResponse,
  redirectResponse,
  textResponse,
  notFoundResponse,
  forbiddenResponse,
} from './response'
import type { TournamentRow } from './tournament'

/** Adonis-style flash bag; legacy never wrote it, so it renders empty. */
export interface FlashBag {
  message: string | null
  error: string | null
}

/** What a registered controller handler may return. */
export type HandlerResult =
  | Response
  | string
  | void
  | null
  | undefined
  | { json: unknown; status?: number }
  | { redirect: string; status?: number }
  | { html: string; status?: number }
  | { text: string; status?: number }
  | { render: string; locals?: Record<string, unknown>; status?: number }

export type Handler = (context: HandlerContext) => HandlerResult | Promise<HandlerResult>

export interface DownloadOptions {
  /** Name presented to the browser (legacy unquoted names are modernised). */
  filename: string
  fallbackContentType?: string
  /** `attachment` (default, file downloads) or `inline` (PDF preview). */
  disposition?: 'attachment' | 'inline'
}

export interface HandlerContext {
  readonly request: Request
  readonly method: string
  readonly path: string
  /** Adonis `request.url()`: path + query string. */
  readonly url: string
  /** Route params (`:id`, `:type`, ...), decoded. */
  readonly params: Readonly<Record<string, string>>
  /** Route definition the request matched (method/path/handler/source). */
  readonly routeDef: RouteDef
  /** Query string values, `qs`-style (`x[]`/repeats -> arrays). */
  readonly query: FormValues
  /** Normalised form values (`''` -> `null`). Same object as `form`. */
  readonly body: FormValues
  /** Alias of `body`, for controller code ported verbatim from Adonis. */
  readonly form: FormValues
  /** Form values exactly as submitted (before empty-string normalisation). */
  readonly rawBody: FormValues
  /** Multipart file uploads, keyed by form field name. */
  readonly files: Readonly<Record<string, UploadedFile[]>>
  readonly cookies: Readonly<Record<string, string>>
  /** CSRF token to expose in views / forms (`data-csrf`, `csrfField()`). */
  readonly csrfToken: string
  readonly csrfField: () => string
  readonly activeTournament: TournamentRow | null
  readonly flash: FlashBag

  /** Legacy `request.file(name, {types, size})`; null when absent/invalid. */
  file(name: string, options?: FileOptions): UploadedFile | null
  /** Legacy `request.input(name)`: body first, then query. */
  input(name: string): FormValue
  /** Legacy `request.get(name)`: query only. */
  get(name: string): FormValue
  /** Legacy `request.only(['a','b'])`: merged query+body, body wins. */
  only<K extends string>(keys: readonly K[]): Partial<Record<K, FormValue>>
  /** Merged query+body (body wins), like Adonis `request.all()`. */
  all(): FormValues
  header(name: string): string | null
  cookie(name: string): string | undefined
  param(name: string): string | undefined

  /** Queue a `Set-Cookie` on the final response. */
  setCookie(name: string, value: string, options?: SetCookieOptions): void

  html(markup: string, status?: number): Response
  json(data: unknown, status?: number): Response
  text(body: string, status?: number): Response
  redirect(location: string, status?: number): Response
  /** Adonis `response.route(name, params)` -> 302. */
  route(name: string, params?: RouteParams): Response
  /** Render a frozen Edge template (view name with dots, like legacy). */
  render(viewName: string, locals?: Record<string, unknown>): Promise<Response>
  /** `ctx.view` alias used by some controller ports. */
  view(viewName: string, locals?: Record<string, unknown>): Promise<Response>
  notFound(message?: string): Response
  forbidden(message?: string): Response
  /** Download helper: `Content-Disposition` quoted + RFC 5987 `filename*`. */
  download(data: Uint8Array | ArrayBuffer | Blob | string, options: DownloadOptions): Response
  /** Stream a server-side file (used by `/file/download` ports). */
  streamFile(filePath: string, options: DownloadOptions): Promise<Response>
}

export interface CreateContextOptions {
  request: Request
  route: RouteDef
  params: Record<string, string | undefined>
  parsed: ParsedBody
  cookies: Record<string, string>
  csrfToken: string
  activeTournament: TournamentRow | null
  /** Shared mutable cookie bag; the dispatcher appends these to the response. */
  pendingCookies: string[]
}

const EMPTY_FLASH: FlashBag = { message: null, error: null }

/** Optional flash-in-cookie hook: legacy never wrote it, so it is empty. */
function readFlash(cookies: Record<string, string>): FlashBag {
  const raw = cookies.flash
  if (!raw) return EMPTY_FLASH
  try {
    const decoded = JSON.parse(decodeURIComponent(raw)) as Partial<FlashBag>
    return {
      message: typeof decoded.message === 'string' ? decoded.message : null,
      error: typeof decoded.error === 'string' ? decoded.error : null,
    }
  } catch {
    return EMPTY_FLASH
  }
}

function queryValues(request: Request): FormValues {
  // Reuse the form parser so `x[]` / repeated query keys behave like `qs`
  // (legacy `request.get()` came from the same query-string parser).
  const { values } = formValuesFromUrl(new URL(request.url).searchParams)
  return values
}

// Identical semantics to `formValuesFrom` for URLSearchParams.
function formValuesFromUrl(searchParams: URLSearchParams): { values: FormValues } {
  return { values: formValuesFrom(searchParams).values }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !(value instanceof Response)
}

/** Build the per-request context handed to registered handlers. */
export function createContext(options: CreateContextOptions): HandlerContext {
  const { request, route: routeDef, parsed, cookies } = options
  const url = new URL(request.url)
  const query = queryValues(request)
  const flash = readFlash(cookies)

  const params: Record<string, string> = {}
  for (const [key, value] of Object.entries(options.params)) {
    if (value !== undefined) params[key] = value
  }

  const merged = (): FormValues => ({ ...query, ...parsed.body })

  const context: HandlerContext = {
    request,
    method: request.method.toUpperCase(),
    path: url.pathname,
    url: `${url.pathname}${url.search}`,
    params,
    routeDef,
    query,
    body: parsed.body,
    form: parsed.body,
    rawBody: parsed.rawBody,
    files: parsed.files,
    cookies,
    csrfToken: options.csrfToken,
    csrfField: () =>
      `<input type="hidden" name="${config.session.csrfFieldName}" value="${options.csrfToken}">`,
    activeTournament: options.activeTournament,
    flash,

    file(name, fileOptions) {
      return selectFile(parsed.files, name, fileOptions)
    },
    input(name) {
      return Object.prototype.hasOwnProperty.call(parsed.body, name) ? parsed.body[name] : query[name]
    },
    get(name) {
      return query[name]
    },
    only(keys) {
      const values = merged()
      const picked: Partial<Record<string, FormValue>> = {}
      for (const key of keys) {
        if (Object.prototype.hasOwnProperty.call(values, key)) picked[key] = values[key]
      }
      return picked as Partial<Record<(typeof keys)[number], FormValue>>
    },
    all() {
      return merged()
    },
    header(name) {
      return request.headers.get(name)
    },
    cookie(name) {
      return cookies[name]
    },
    param(name) {
      return params[name]
    },
    setCookie(name, value, cookieOptions) {
      options.pendingCookies.push(serializeCookie(name, value, cookieOptions))
    },

    html(markup, status = 200) {
      return htmlResponse(markup, status)
    },
    json(data, status = 200) {
      return jsonResponse(data, status)
    },
    text(body, status = 200) {
      return textResponse(body, status)
    },
    redirect(location, status = 302) {
      return redirectResponse(location, status)
    },
    route(name, routeParams) {
      const target = routeUrl(name, routeParams)
      return redirectResponse(target ?? '/', 302)
    },
    async render(viewName, locals = {}) {
      const markup = await renderView(
        viewName,
        { flash, ...locals },
        {
          csrfToken: options.csrfToken,
          // The legacy `url` view global is the PATHNAME ONLY (Adonis
          // AppProvider shares `request.url()` whose query string is stripped):
          // the sidebar uses `url.includes(...)`, and passing `?kategori=…`
          // would light up the "Kategori" item on /undian/seni. Verified against
          // the oracle: /undian/seni?kategori=1 has exactly one active item.
          url: url.pathname,
          activeTournament: options.activeTournament,
        },
      )
      return htmlResponse(markup)
    },
    async view(viewName, locals = {}) {
      return context.render(viewName, locals)
    },
    notFound(message) {
      return notFoundResponse(message)
    },
    forbidden(message) {
      return forbiddenResponse(message)
    },
    download(data, downloadOptions) {
      return fileDownloadResponse(data, downloadOptions)
    },
    async streamFile(filePath, downloadOptions) {
      const file = Bun.file(filePath)
      if (!(await file.exists())) return notFoundResponse()
      return fileDownloadResponse(file, downloadOptions)
    },
  }

  return context
}

function contentDisposition(filename: string, disposition: 'attachment' | 'inline'): string {
  // Plan §6 deviation 8: quoted filename plus RFC 5987 `filename*` so names with
  // spaces (generated xlsx/docx names) are no longer malformed.
  const quoted = filename.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  return `${disposition}; filename="${quoted}"; filename*=UTF-8''${encodeURIComponent(filename)}`
}

function fileDownloadResponse(
  data: Uint8Array | ArrayBuffer | Blob | string,
  options: DownloadOptions,
): Response {
  const headers = new Headers()
  headers.set('content-disposition', contentDisposition(options.filename, options.disposition ?? 'attachment'))
  const contentType = options.fallbackContentType ?? contentTypeFor(options.filename)
  headers.set('content-type', contentType)
  return new Response(data as never, { status: 200, headers })
}

/**
 * Normalise a handler return value into a `Response`.
 *
 * `{render: ...}` is the only asynchronous descriptor; everything else maps
 * directly through the helper above.
 */
export async function resolveHandlerResult(
  result: HandlerResult,
  context: HandlerContext,
): Promise<Response> {
  if (result instanceof Response) return result
  if (typeof result === 'string') return htmlResponse(result)
  if (result === null || result === undefined) return new Response(null, { status: 200 })
  if (!isPlainObject(result)) return jsonResponse(result as unknown)

  if ('redirect' in result) return redirectResponse(String(result.redirect), result.status ?? 302)
  if ('json' in result) return jsonResponse(result.json, result.status ?? 200)
  if ('render' in result) {
    const response = await context.render(String(result.render), result.locals ?? {})
    return result.status === undefined ? response : new Response(response.body, { status: result.status, headers: response.headers })
  }
  if ('html' in result) return htmlResponse(String(result.html), result.status ?? 200)
  if ('text' in result) return textResponse(String(result.text), result.status ?? 200)

  // Unknown descriptor: fail loudly in development instead of guessing.
  throw new Error(`Unsupported handler result: ${JSON.stringify(result)}`)
}
