/**
 * Edge view adapter — renders the FROZEN legacy templates in `resources/views`
 * with the legacy engine (`edge.js@1.1.4`, the exact version Adonis 4.1 used).
 *
 * Why the old engine: "UI stays the same" is a byte-level contract. Edge 1.1.4
 * has peculiar but load-bearing semantics (bare-falsy identifiers render ``,
 * member chains render the literal `null`/`undefined`, directive lines emit no
 * newline). Rendering the unchanged templates with the unchanged engine makes
 * parity a property of the design instead of a porting exercise.
 * Verified: GET / reproduces the oracle capture byte-for-byte
 * (tests/views/index-parity.test.ts).
 *
 * This module is the ONLY place that knows about the engine. Everything else
 * calls `renderView()`.
 */
import { createRequire } from 'node:module'
import { config } from '../config'
import { routeUrl, type RouteParams } from '../routes'

const require = createRequire(import.meta.url)
/* eslint-disable @typescript-eslint/no-var-requires */
// edge.js 1.1.4 is CommonJS and ships no types.
const Edge = require('edge.js/src/Edge') as new () => any
/* eslint-enable @typescript-eslint/no-var-requires */

/** Per-request values that the legacy app exposed as view locals. */
export interface ViewContext {
  /** CSRF token for forms (`csrfField()`) and the `data-csrf` attribute. */
  csrfToken: string
  /**
   * The legacy `url` view global: PATHNAME ONLY (e.g. `/tanding/gelanggang/1`).
   * Templates use `url.includes(...)` for sidebar highlighting; the query string
   * is NOT part of it. Full path+query is passed separately as the `current_url`
   * local by pages that need it (legacy `request.url()`).
   */
  url: string
  /** Active tournament row (snake_case columns) or null. */
  activeTournament: Record<string, unknown> | null
}

type Helper = (this: any, ...args: any[]) => unknown

/** Adonis framework global `style(path, skipExt)` -> Safe `<link … />`. */
function style(this: any, path: string, skipExt?: boolean): unknown {
  const file = path.endsWith('.css') || skipExt ? path : `${path}.css`
  return safe.call(this, `<link rel="stylesheet" href="${publicUrl(file)}" />`)
}

/** Adonis framework global `script(path, skipExt)` -> Safe `<script …></script>`. */
function script(this: any, path: string, skipExt?: boolean): unknown {
  const file = path.endsWith('.js') || skipExt ? path : `${path}.js`
  return safe.call(this, `<script type="text/javascript" src="${publicUrl(file)}"></script>`)
}

/** Adonis framework global `route(name, params)` — URL of a named route. */
const route: Helper = (name: string, params: RouteParams = {}) => routeUrl(name, params) ?? ''

/** lodash `_.range` as used by `range(activeTournament.jumlah_gelanggang)`. */
function range(start: number, end?: number): number[] {
  const from = end === undefined ? 0 : start
  const to = end === undefined ? Number(start) : end
  const out: number[] = []
  if (!Number.isFinite(from) || !Number.isFinite(to)) return out
  for (let i = from; i < to; i++) out.push(i)
  return out
}

/** lodash `_.lowerCase`-ish helper (templates only lower-case names). */
function lowerCase(value: unknown): string {
  return String(value ?? '').toLowerCase()
}

function publicUrl(path: string): string {
  return path.startsWith('/') ? path : `/${path}`
}

/**
 * edge.js only treats values as trusted HTML when they are instances of its
 * private `Safe` class, obtained via `Context.safe()`. Template helpers are
 * invoked with the render context as `this` (Context.callFn), so delegate.
 */
function safe(this: any, html: string): unknown {
  return typeof this?.safe === 'function' ? this.safe(html) : html
}

/** Adonis `view.render('a.b')` -> `resources/views/a/b.edge`. */
function normalizeViewName(name: string): string {
  return name.replace(/\./g, '/')
}

export interface Renderer {
  renderView(
    name: string,
    locals?: Record<string, unknown>,
    ctx?: Partial<ViewContext>,
  ): Promise<string>
}

/** Build an independent renderer (used by tests and for isolated roots). */
export function createRenderer(options: { viewsRoot?: string } = {}): Renderer {
  const engine = new Edge()
  engine.registerViews(options.viewsRoot ?? config.paths.views)
  engine.global('route', route)
  engine.global('style', style)
  engine.global('script', script)
  engine.global('range', range)
  engine.global('lowerCase', lowerCase)

  return {
    async renderView(name, locals = {}, ctx = {}) {
      const context: ViewContext = {
        csrfToken: ctx.csrfToken ?? '',
        url: ctx.url ?? '/',
        activeTournament: ctx.activeTournament ?? null,
      }

      const csrfField: Helper = function (this: any) {
        return safe.call(this, `<input type="hidden" name="_csrf" value="${context.csrfToken}">`)
      }

      const data: Record<string, unknown> = {
        ...locals,
        // Per-request locals win over globals in edge.js resolution order:
        // frames -> presenter -> locals -> globals.
        csrfToken: context.csrfToken,
        csrfField,
        url: context.url,
        // Always present, exactly like the legacy TournamentHelper which shared
        // it (null when no tournament is active). `@if(activeTournament != null)`
        // leans on the difference between an absent local ('') and a null local.
        activeTournament: context.activeTournament,
      }

      const rendered = await engine.render(normalizeViewName(name), data)
      // edge.js can resolve to a non-string for a template whose every line is a
      // directive (empty output); normalise so callers always get markup.
      return typeof rendered === 'string' ? rendered : String(rendered ?? '')
    },
  }
}

const defaultRenderer = createRenderer()

/**
 * Render a legacy template with the application view root.
 *
 * @param name    Controller-style name (`tanding.dewan`) or path (`layouts/layout`).
 * @param locals  The exact view data the legacy controller passed.
 * @param ctx     Per-request locals: `csrfToken`, `url`, `activeTournament`.
 */
export function renderView(
  name: string,
  locals: Record<string, unknown> = {},
  ctx: ViewContext,
): Promise<string> {
  return defaultRenderer.renderView(name, locals, ctx)
}

export { style, script, route, range, lowerCase, normalizeViewName }
