/**
 * PDF print export — parity port of `TandingController.exportToPdf`
 * (`legacy/app/Controllers/Http/TandingController.js:153-163`, audited in
 * `docs/audit/07-assets-io-ops.md` §4.3 and `docs/audit/03-tanding-engine.md` §6.3).
 *
 * Legacy calls:
 *   puppeteer.launch({ headless: true })
 *   page.setViewport({ width: 1645, height: 868 })
 *   page.goto(printed_url, { waitUntil: 'networkidle2' })
 *   page.pdf({ printBackground: true, landscape: true, scale: 0.6 })
 *   browser.close()
 *
 * The rewrite keeps that rendering contract (viewport, wait condition, US
 * Letter landscape, scale 0.6) but uses `puppeteer-core` with an explicitly
 * resolved Chromium, adds the 30 s timeout legacy got implicitly, and always
 * closes the browser in `finally` (legacy leaked Chromium on every error).
 *
 * ## Chromium binary resolution (plan D8)
 *   1. `explicitPath` argument
 *   2. `config.exports.chromiumPath` (`CHROMIUM_PATH` env, read at boot)
 *   3. `process.env.CHROMIUM_PATH` again (tests/embedders may set it after import)
 *   4. Playwright's cached browser: `$PLAYWRIGHT_BROWSERS_PATH` or
 *      `~/.cache/ms-playwright/chromium-<rev>/chrome-linux{64}/chrome`
 *      (`chrome-linux64` is the real layout of chromium-1228; `chrome-linux`
 *      is the layout older Playwright revisions used)
 *   5. `chromium`, `chromium-browser`, `google-chrome`, `google-chrome-stable`
 *      on `PATH`
 *
 * ## Chromium shared libraries (this host / CI images)
 * A Playwright browser binary needs the Chromium `.so` set (`libatk`, `libcairo`,
 * `libgbm`, `libpango`, `libXcomposite`, …). They may not be installed
 * system-wide. Resolution order for a library directory:
 *   1. `CHROMIUM_LIBS` / `CHROMIUM_LIBS_PATH` (a directory, or a `:`-separated
 *      list. Both the directory itself and the common Ubuntu layouts inside it
 *      are checked: `runtime/usr/lib/x86_64-linux-gnu`,
 *      `usr/lib/x86_64-linux-gnu`, `lib/x86_64-linux-gnu`)
 *   2. `/tmp/*browser-libs*` roots (this sandbox's extracted Chromium sysroot:
 *      `/tmp/visfes-browser-libs.<suffix>/runtime/usr/lib/x86_64-linux-gnu`)
 * The launch is attempted first with the host environment. If (and only if) it
 * fails with a missing-shared-library error, it is retried with
 * `LD_LIBRARY_PATH` pointing at the resolved directory. Launch is independently
 * retried with `--no-sandbox --disable-setuid-sandbox` when the host has no
 * usable Chromium sandbox (container/user-namespace restrictions); both fallbacks
 * can compose.
 *
 * Verified working on this host:
 *   executable: /home/agent/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome
 *   libs dir:   /tmp/visfes-browser-libs.lsAynN/runtime/usr/lib/x86_64-linux-gnu
 *   env:        CHROMIUM_LIBS=<libs dir> (or LD_LIBRARY_PATH=<libs dir>)
 *   args:       --disable-dev-shm-usage --no-sandbox --disable-setuid-sandbox
 * The libs dir is auto-detected now, so `bun test tests/exports` needs no env.
 */
import { constants } from 'node:fs'
import { access, readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import puppeteer, {
  type Browser,
  type LaunchOptions,
  type PDFOptions,
  type WaitForOptions,
} from 'puppeteer-core'
import { config } from '../config'

/** Legacy viewport (`TandingController.js:157`). */
export const PDF_VIEWPORT = { width: 1645, height: 868 } as const
/** Puppeteer's default page size is US Letter; legacy never overrode it. */
export const PDF_PAGE_FORMAT: NonNullable<PDFOptions['format']> = 'Letter'
/** Legacy `page.pdf({ landscape: true, scale: 0.6 })`. */
export const PDF_LANDSCAPE = true
export const PDF_SCALE = 0.6
export const PDF_PRINT_BACKGROUND = true
export const PDF_TIMEOUT_MS = 30_000

const SANDBOX_ERROR_PATTERN = /sandbox/i
/** Puppeteer surfaces the dynamic loader's stderr in its launch error. */
const MISSING_LIBRARY_PATTERN =
  /error while loading shared libraries|cannot open shared object file|=> not found/i
/** Env vars that may point at a Chromium shared-library directory. */
export const CHROMIUM_LIBS_ENV_VARS = ['CHROMIUM_LIBS', 'CHROMIUM_LIBS_PATH'] as const
/** Ubuntu layouts inside an extracted sysroot root. */
const LIBRARY_SUBDIRS = [
  'runtime/usr/lib/x86_64-linux-gnu',
  'usr/lib/x86_64-linux-gnu',
  'lib/x86_64-linux-gnu',
] as const
/** Enough to recognise a Chromium dependency directory. */
const LIBRARY_MARKERS = ['libatk-1.0.so.0', 'libcairo.so.2', 'libgbm.so.1'] as const
/** Additional launch args needed when the host sandbox is unusable. */
const NO_SANDBOX_ARGS = ['--no-sandbox', '--disable-setuid-sandbox'] as const

export interface RenderPdfOptions {
  /** Override the Chromium binary (highest priority). */
  chromiumPath?: string
  viewport?: { width: number; height: number }
  format?: PDFOptions['format']
  landscape?: boolean
  printBackground?: boolean
  scale?: number
  /** Navigation wait condition; legacy used `networkidle2`. */
  waitUntil?: WaitForOptions['waitUntil']
  /** Navigation + PDF timeout in ms (default 30 s, legacy's implicit value). */
  timeoutMs?: number
  /** Extra Chromium launch args (default: `--disable-dev-shm-usage`). */
  launchArgs?: string[]
  /** Extra environment passed to the Chromium child (e.g. `LD_LIBRARY_PATH`). */
  env?: Record<string, string | undefined>
}

export class ChromiumNotFoundError extends Error {
  readonly tried: readonly string[]

  constructor(tried: readonly string[]) {
    super(
      'Chromium not found for PDF export. Tried:\n' +
        tried.map((p) => `  - ${p}`).join('\n') +
        '\nSet CHROMIUM_PATH or install Chromium/Google Chrome.',
    )
    this.name = 'ChromiumNotFoundError'
    this.tried = tried
  }
}

/**
 * Chromium was found but cannot start because its shared libraries are absent
 * and no library directory could be discovered. `lddOutput` is the exact
 * diagnostic to paste into infra/CI issues.
 */
export class ChromiumLibrariesNotFoundError extends Error {
  readonly executablePath: string
  readonly triedLibraryDirs: readonly string[]
  readonly missingLibraries: readonly string[]
  readonly lddOutput: string

  constructor(executablePath: string, triedLibraryDirs: readonly string[]) {
    const { missing, output } = inspectMissingLibraries(executablePath)
    super(
      [
        `Chromium at ${executablePath} cannot start: missing shared libraries.`,
        `Missing: ${missing.length ? missing.join(', ') : '(not reported by ldd)'}`,
        `Library directories tried: ${triedLibraryDirs.length ? triedLibraryDirs.join(', ') : '(none)'}`,
        'Set CHROMIUM_LIBS (or CHROMIUM_LIBS_PATH) to a directory containing the Chromium libs,',
        'e.g. /tmp/visfes-browser-libs.*/runtime/usr/lib/x86_64-linux-gnu.',
        'ldd output:',
        output || '(ldd unavailable)',
      ].join('\n'),
    )
    this.name = 'ChromiumLibrariesNotFoundError'
    this.executablePath = executablePath
    this.triedLibraryDirs = triedLibraryDirs
    this.missingLibraries = missing
    this.lddOutput = output
  }
}

async function isReadable(path: string): Promise<boolean> {
  try {
    await access(path, constants.R_OK)
    return true
  } catch {
    return false
  }
}

async function isExecutableFile(path: string): Promise<boolean> {
  if (!path) return false
  try {
    if (!(await stat(path)).isFile()) return false
    await access(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

function pushCandidate(list: string[], value: string | null | undefined): void {
  if (!value) return
  if (list.includes(value)) return
  list.push(value)
}

/** Playwright cache roots, newest revision first. */
async function playwrightBrowserDirs(): Promise<string[]> {
  const cacheRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), '.cache', 'ms-playwright')

  let entries: string[]
  try {
    entries = await readdir(cacheRoot)
  } catch {
    return []
  }

  const revisionOf = (name: string, prefix: string): number => {
    const raw = name.slice(prefix.length)
    const parsed = Number.parseInt(raw, 10)
    return Number.isFinite(parsed) ? parsed : -1
  }

  const full = entries
    .filter((name) => /^chromium-\d+$/.test(name))
    .sort((a, b) => revisionOf(b, 'chromium-') - revisionOf(a, 'chromium-'))
  const shell = entries
    .filter((name) => /^chromium_headless_shell-\d+$/.test(name))
    .sort((a, b) => revisionOf(b, 'chromium_headless_shell-') - revisionOf(a, 'chromium_headless_shell-'))

  return [
    ...full.map((name) => join(cacheRoot, name)),
    ...shell.map((name) => join(cacheRoot, name)),
  ]
}

/** Every Chromium path the resolver will consider, in priority order. */
export async function chromiumCandidatePaths(explicitPath?: string): Promise<string[]> {
  const candidates: string[] = []

  pushCandidate(candidates, explicitPath)
  pushCandidate(candidates, config.exports.chromiumPath)
  pushCandidate(candidates, process.env.CHROMIUM_PATH)

  for (const dir of await playwrightBrowserDirs()) {
    // chromium-1228 ships `chrome-linux64/chrome`; older revisions `chrome-linux/chrome`.
    pushCandidate(candidates, join(dir, 'chrome-linux64', 'chrome'))
    pushCandidate(candidates, join(dir, 'chrome-linux', 'chrome'))
    // Headless-shell revisions ("shell" mode) are a last resort: they can print
    // PDFs but are not the browser legacy used.
    pushCandidate(
      candidates,
      join(dir, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
    )
    pushCandidate(candidates, join(dir, 'chrome-linux', 'headless_shell'))
  }

  for (const name of ['chromium', 'chromium-browser', 'google-chrome', 'google-chrome-stable']) {
    pushCandidate(candidates, Bun.which(name))
  }

  return candidates
}

/**
 * Resolve an executable Chromium. Throws `ChromiumNotFoundError` listing every
 * path that was tried when none exists.
 */
export async function resolveChromiumPath(explicitPath?: string): Promise<string> {
  const candidates = await chromiumCandidatePaths(explicitPath)
  for (const candidate of candidates) {
    if (await isExecutableFile(candidate)) return candidate
  }
  throw new ChromiumNotFoundError(candidates)
}

function expandLibraryRoot(root: string, push: (path: string) => void): void {
  push(root)
  for (const subdir of LIBRARY_SUBDIRS) push(join(root, subdir))
}

async function isUsableLibraryDir(dir: string): Promise<boolean> {
  for (const marker of LIBRARY_MARKERS) {
    if (await isReadable(join(dir, marker))) return true
  }
  return false
}

/**
 * Every directory that may contain the Chromium `.so` files, in priority order:
 * explicit env (`CHROMIUM_LIBS` / `CHROMIUM_LIBS_PATH`, possibly `:`-separated),
 * then the extracted browser-sysroot directories under `/tmp/*browser-libs*`.
 */
export async function chromiumLibraryDirCandidates(): Promise<string[]> {
  const candidates: string[] = []
  const push = (path: string): void => pushCandidate(candidates, path)

  for (const envName of CHROMIUM_LIBS_ENV_VARS) {
    const raw = process.env[envName]
    if (!raw) continue
    for (const entry of raw.split(':')) {
      const trimmed = entry.trim()
      if (trimmed) expandLibraryRoot(trimmed, push)
    }
  }

  try {
    const tmpEntries = await readdir('/tmp')
    const roots = tmpEntries
      .filter((name) => name.includes('browser-libs'))
      .sort()
      .reverse()
    for (const root of roots) expandLibraryRoot(join('/tmp', root), push)
  } catch {
    // /tmp is always present on Linux, but never let diagnosis break rendering.
  }

  return candidates
}

/**
 * First usable Chromium shared-library directory, or `null`. Exported for
 * diagnostics and for the PDF smoke test's preflight logging.
 */
export async function resolveChromiumLibraryPath(): Promise<string | null> {
  for (const candidate of await chromiumLibraryDirCandidates()) {
    if (await isUsableLibraryDir(candidate)) return candidate
  }
  return null
}

function prependLibraryPath(libsDir: string, inherited: string | undefined): string {
  const current = inherited ?? process.env.LD_LIBRARY_PATH
  const parts = [libsDir, ...(current ? current.split(':') : [])].filter((part) => part !== '')
  return [...new Set(parts)].join(':')
}

/** Exact `ldd` diagnostic for an unusable Chromium binary. */
function inspectMissingLibraries(executablePath: string): { missing: string[]; output: string } {
  try {
    const result = Bun.spawnSync({ cmd: ['ldd', executablePath] })
    const output = `${result.stdout.toString()}${result.stderr.toString()}`.trim()
    const missing = [...output.matchAll(/^\s*(\S+) => not found/gm)].map((match) => match[1])
    return { missing, output }
  } catch {
    return { missing: [], output: '' }
  }
}

async function launchOnce(
  executablePath: string,
  timeout: number,
  args: string[],
  env: RenderPdfOptions['env'],
): Promise<Browser> {
  const options: LaunchOptions = {
    executablePath,
    headless: true,
    timeout,
    args,
  }
  if (env) options.env = { ...process.env, ...env }
  return puppeteer.launch(options)
}

/**
 * Launch headless Chromium, adding the two host workarounds only when the first
 * attempt proves they are needed:
 *  - `--no-sandbox --disable-setuid-sandbox` for hosts without a usable sandbox;
 *  - `LD_LIBRARY_PATH` for a host whose Chromium shared libraries are in a
 *    non-system prefix (auto-detected, or `CHROMIUM_LIBS`).
 * Both can compose (e.g. attempt 1: no libs; attempt 2: libs, no sandbox fails;
 * attempt 3: libs + no-sandbox succeeds).
 */
async function launchChromium(
  executablePath: string,
  timeout: number,
  baseArgs: string[],
  baseEnv: RenderPdfOptions['env'],
): Promise<Browser> {
  let useNoSandbox = false
  let useLibraries = false
  let libraryDir: string | null | undefined
  let lastError: unknown

  for (let attempt = 0; attempt < 4; attempt++) {
    const args = useNoSandbox ? [...baseArgs, ...NO_SANDBOX_ARGS] : baseArgs
    let env = baseEnv
    if (useLibraries && libraryDir) {
      env = {
        ...(env ?? {}),
        LD_LIBRARY_PATH: prependLibraryPath(libraryDir, env?.LD_LIBRARY_PATH),
      }
    }

    try {
      return await launchOnce(executablePath, timeout, args, env)
    } catch (error) {
      lastError = error
      const message = String(error)

      if (!useNoSandbox && SANDBOX_ERROR_PATTERN.test(message)) {
        useNoSandbox = true
        continue
      }

      if (!useLibraries && MISSING_LIBRARY_PATTERN.test(message)) {
        if (libraryDir === undefined) libraryDir = await resolveChromiumLibraryPath()
        if (libraryDir) {
          useLibraries = true
          continue
        }
        throw new ChromiumLibrariesNotFoundError(
          executablePath,
          await chromiumLibraryDirCandidates(),
        )
      }

      throw error
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Chromium failed to launch from ${executablePath}: ${String(lastError)}`)
}

function assertPrintableUrl(url: string): void {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`renderPdf: invalid URL ${JSON.stringify(url)}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `renderPdf: only http(s) URLs are printable, got ${parsed.protocol} (${JSON.stringify(url)})`,
    )
  }
}

/**
 * Render a page to PDF bytes with legacy Puppeteer settings.
 *
 * The browser is always closed (success or failure). The URL must be http(s);
 * callers are expected to pass the app's own print URL
 * (`?for_printed=1`), replacing legacy's unvalidated SSRF sink.
 */
export async function renderPdf(url: string, options: RenderPdfOptions = {}): Promise<Buffer> {
  assertPrintableUrl(url)

  const executablePath = await resolveChromiumPath(options.chromiumPath)
  const timeout = options.timeoutMs ?? PDF_TIMEOUT_MS
  const args = options.launchArgs ?? ['--disable-dev-shm-usage']
  const viewport = options.viewport ?? PDF_VIEWPORT

  let browser: Browser | undefined
  try {
    browser = await launchChromium(executablePath, timeout, args, options.env)

    const page = await browser.newPage()
    await page.setViewport({ width: viewport.width, height: viewport.height })
    await page.goto(url, {
      waitUntil: options.waitUntil ?? 'networkidle2',
      timeout,
    })

    const pdf = await page.pdf({
      format: options.format ?? PDF_PAGE_FORMAT,
      landscape: options.landscape ?? PDF_LANDSCAPE,
      printBackground: options.printBackground ?? PDF_PRINT_BACKGROUND,
      scale: options.scale ?? PDF_SCALE,
      timeout,
    })

    return Buffer.from(pdf)
  } finally {
    if (browser) {
      try {
        await browser.close()
      } catch {
        // A crashed browser can throw on close; never mask the original error.
      }
    }
  }
}
