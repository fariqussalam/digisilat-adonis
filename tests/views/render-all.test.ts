/**
 * Smoke test: every one of the 46 frozen Edge templates must render through the
 * adapter without throwing. Byte-level parity against real data is covered by
 * the fixture suites in later phases; this one guards the engine adapter and the
 * helper surface against regressions (e.g. an engine bump that breaks `@each`).
 *
 * Locals are auto-derived: each template is scanned for the root identifiers its
 * expressions use, and every identifier is bound to a "magic" proxy that behaves
 * like an empty-ish value (length 0, empty iterable, no-op methods).
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { renderView } from '../../src/views/index'

const root = join(import.meta.dir, '..', '..')
const viewsRoot = join(root, 'resources', 'views')

function walk(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (entry.endsWith('.edge')) out.push(full)
  }
  return out
}

function magic(): any {
  const target = function () {} as any
  return new Proxy(target, {
    get(_target, prop) {
      if (typeof prop === 'symbol') {
        if (prop === Symbol.iterator) return function* () {}
        if (prop === Symbol.toPrimitive) return () => ''
        if (prop === Symbol.toStringTag) return 'MagicValue'
        return undefined
      }
      if (prop === 'length') return 0
      if (prop === 'toString' || prop === 'valueOf') return () => ''
      if (prop === 'includes') return () => false
      if (prop === 'join') return () => ''
      if (prop === 'then') return undefined
      if (prop === 'toLowerCase') return () => ''
      return magic()
    },
    apply() {
      return magic()
    },
    has() {
      return true
    },
  })
}

const RESERVED = new Set([
  'true', 'false', 'null', 'undefined', 'new', 'typeof', 'in', 'of', 'instanceof',
  'this', 'return', 'void', 'function', 'let', 'const', 'var', 'if', 'else',
  'length', 'index', 'join', 'includes', 'toString', 'toLowerCase', 'toUpperCase',
  '$loop', 'Math', 'Object', 'Array', 'String', 'Number', 'Boolean', 'JSON',
])

const HELPERS = new Set([
  'route', 'style', 'script', 'csrfField', 'csrfToken', 'url', 'range', 'lowerCase',
  'activeTournament', 'flash', 'is', 'old', 'batch', 'toJSON',
])

/** Root identifiers referenced by a template's expressions. */
function identifiers(template: string): Set<string> {
  const found = new Set<string>()
  const regions: string[] = []
  for (const match of template.matchAll(/\{\{\{?([^}]+?)\}?\}\}/g)) regions.push(match[1])
  for (const match of template.matchAll(/@(if|elseif|each|set)\(([^\n]*)\)/g)) {
    regions.push(match[2])
    // `@each(x in list)` declares x; only `list` is a root local.
    const each = match[2].match(/^\s*([A-Za-z_$][\w$]*)\s+in\s+([\s\S]+)$/)
    if (each) regions.pop()
  }
  for (const region of regions) {
    for (const match of region.matchAll(/(^|[^.\w$])([A-Za-z_$][\w$]*)/g)) {
      const name = match[2]
      if (!RESERVED.has(name) && !HELPERS.has(name)) found.add(name)
    }
  }
  return found
}

const templates = walk(viewsRoot)
const viewNames = templates.map((file) => relative(viewsRoot, file).replace(/\.edge$/, ''))

describe('all templates render', () => {
  it('finds all 46 templates', () => {
    expect(templates.length).toBe(46)
  })

  for (const file of templates) {
    const name = relative(viewsRoot, file).replace(/\.edge$/, '')
    // Layouts are not standalone templates: edge.js expects a child template's
    // @section blocks and throws `hasSection` when rendered directly. They are
    // exercised through every page that uses @layout instead.
    if (name.startsWith('layouts/')) continue
    it(`renders ${name}`, async () => {
      const source = readFileSync(file, 'utf8')
      const locals: Record<string, unknown> = {}
      for (const id of identifiers(source)) locals[id] = magic()

      const html = await renderView(name, locals, {
        csrfToken: 'TOKEN',
        url: '/' + name,
        activeTournament: magic(),
      })

      expect(typeof html).toBe('string')
      // Layouts only materialise when a child uses @layout, and partials are
      // included in context, so direct rendering legitimately yields little or
      // no output for them. Pages must always produce markup.
      const isFragment = name.startsWith('partials/')
      if (!isFragment) expect(html.length).toBeGreaterThan(0)
    })
  }
})

export { viewNames }
