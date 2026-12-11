#!/usr/bin/env bun
/**
 * Visual regression: screenshot every captured HTML fixture route and report
 * per-pixel differences between two servers.
 *
 *   # compare the new app against the legacy oracle
 *   bun scripts/verify/screenshots.ts \
 *     --base-url http://127.0.0.1:3000 --legacy-url http://127.0.0.1:13333
 *
 *   # capture only one side (artefacts for manual review)
 *   bun scripts/verify/screenshots.ts --base-url http://127.0.0.1:3000
 *
 *   # chromium lives elsewhere / needs extra shared libs on this host
 *   CHROMIUM_PATH=/path/to/chrome CHROMIUM_LIBS=/path/to/libs bun scripts/verify/screenshots.ts ...
 *
 * Uses `puppeteer-core` (already a dependency) with the cached Playwright
 * Chromium. No image library is added: PNG decoding and the pixel diff live in
 * lib/png.ts. Screenshots are 1366x768, plus 1920x1080 "arena" shots for the
 * live-scoring pages (tanding-gelanggang-1, seni-pool-1).
 *
 * Artefacts: scripts/verify/.artifacts/screenshots/<side>/<slug>__<w>x<h>.png
 *            scripts/verify/.artifacts/screenshots/diff/<slug>__<w>x<h>.png
 *
 * Exit codes: 0 all captures/compares within threshold · 1 pixel/diff failure
 * or page error · 2 setup error (no URL, no Chromium, bad fixtures).
 */

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import puppeteer, { type Browser, type Page } from 'puppeteer-core'
import { UsageError, intOption, parseArgv } from './lib/cli'
import {
  artifactsDir,
  defaultHttpFixturesDir,
  loadHttpIndex,
  resolveFromRepo,
  type HttpFixtureEntry,
} from './lib/fixtures'
import { decodePng, diffImages, encodePngRgba, renderDiffImage } from './lib/png'
import { buildReport, finish, setupError, useColor, type CheckResult } from './lib/report'

const ARENA_SLUGS = ['tanding-gelanggang-1', 'seni-pool-1']

const CHROMIUM_CANDIDATES = [
  '/home/agent/.cache/ms-playwright/chromium-1228/chrome-linux64/chrome',
  '/home/agent/.cache/ms-playwright/chromium-1228/chrome-linux/chrome',
  '/home/agent/.cache/ms-playwright/chromium_headless_shell-1228/chrome-headless-shell-linux64/chrome-headless-shell',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/google-chrome',
]

function usage(): string {
  return `Usage: bun scripts/verify/screenshots.ts --base-url <url> [--legacy-url <url>] [options]

Options:
  --base-url <url>        App under test (also BASE_URL env)
  --legacy-url <url>      Reference server to compare with (also LEGACY_URL env)
  --fixtures-dir <dir>    HTTP fixtures (default legacy/fixtures/http)
  --routes <a,b,c>        Only these fixture slugs
  --out <dir>             Artefact dir (default scripts/verify/.artifacts/screenshots)
  --chromium <path>       Chromium executable (also CHROMIUM_PATH)
  --chromium-libs <dir>   Extra shared libs dir, prepended to LD_LIBRARY_PATH (also CHROMIUM_LIBS)
  --viewport <WxH>        Default viewport (default 1366x768)
  --arena-viewport <WxH>  Arena viewport (default 1920x1080)
  --arena <a,b>           Arena slugs (default ${ARENA_SLUGS.join(',')})
  --threshold <percent>   Max allowed differing pixels per image (default 0.5)
  --timeout <ms>          Navigation timeout (default 30000)
  --json                  Machine-readable report on stdout
  --verbose               Print passing captures too`
}

function parseViewport(value: string, flag: string): { width: number; height: number } {
  const match = /^(\d+)x(\d+)$/.exec(value.trim())
  if (!match) throw new UsageError(`--${flag} must look like 1366x768 (got ${JSON.stringify(value)})`)
  const width = Number(match[1])
  const height = Number(match[2])
  if (width < 100 || height < 100 || width > 10_000 || height > 10_000) {
    throw new UsageError(`--${flag} dimensions out of range: ${value}`)
  }
  return { width, height }
}

function findChromium(explicit?: string): string {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`Chromium not found: ${explicit}`)
    return explicit
  }
  for (const candidate of CHROMIUM_CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  throw new Error(
    `no Chromium executable found. Set CHROMIUM_PATH or --chromium. Tried:\n  ${CHROMIUM_CANDIDATES.join('\n  ')}`,
  )
}

/**
 * Some hosts (this one included) have the Playwright Chromium but not every
 * shared library it links against. An extracted libs directory may exist under
 * /tmp; accept it explicitly or auto-detect it.
 */
function findExtraLibs(explicit?: string): string | undefined {
  if (explicit) {
    if (!existsSync(explicit)) throw new Error(`--chromium-libs directory not found: ${explicit}`)
    return explicit
  }
  const envLibs = process.env.CHROMIUM_LIBS
  if (envLibs) return envLibs
  try {
    for (const entry of readdirSync('/tmp')) {
      if (!entry.startsWith('visfes-browser-libs')) continue
      const candidate = join('/tmp', entry, 'runtime/usr/lib/x86_64-linux-gnu')
      if (existsSync(candidate)) return candidate
    }
  } catch {
    // /tmp unreadable: fall through
  }
  return undefined
}

async function launchBrowser(executablePath: string, libsDir: string | undefined): Promise<Browser> {
  const args = [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--disable-gpu',
    '--hide-scrollbars',
    '--force-device-scale-factor=1',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ]
  const env: Record<string, string | undefined> = { ...process.env }
  if (libsDir) {
    env.LD_LIBRARY_PATH = [libsDir, env.LD_LIBRARY_PATH].filter(Boolean).join(':')
  }
  return puppeteer.launch({ executablePath, headless: true, args, env })
}

async function capture(
  page: Page,
  url: string,
  viewport: { width: number; height: number },
  outputPath: string,
  timeoutMs: number,
): Promise<{ status: number; bytes: number }> {
  await page.setViewport({ width: viewport.width, height: viewport.height })
  const response = await page.goto(url, { waitUntil: 'networkidle0', timeout: timeoutMs })
  // Give webfonts/images one extra tick; both sides run the same browser.
  await page.evaluate(() => {
    const doc = (globalThis as unknown as { document?: { fonts?: { ready?: Promise<unknown> } } }).document
    return doc?.fonts?.ready
  })
  await Bun.sleep(50)
  const buffer = await page.screenshot({ type: 'png' })
  await Bun.write(outputPath, buffer)
  return { status: response?.status() ?? 0, bytes: buffer.length }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MiB`
}

async function main(): Promise<void> {
  const cli = parseArgv(process.argv.slice(2))
  if (cli.has('help')) {
    process.stdout.write(`${usage()}\n`)
    process.exit(0)
  }

  const startedAt = new Date().toISOString()
  const json = cli.has('json')
  const verbose = cli.has('verbose')
  const color = useColor()

  let baseUrl: string | undefined
  let legacyUrl: string | undefined
  let fixturesDir: string
  let outDir: string
  let viewport: { width: number; height: number }
  let arenaViewport: { width: number; height: number }
  let arenaSlugs: string[]
  let threshold: number
  let timeoutMs: number
  let selected: string[]
  try {
    baseUrl = (cli.get('base-url') ?? process.env.BASE_URL)?.replace(/\/+$/, '')
    legacyUrl = (cli.get('legacy-url') ?? process.env.LEGACY_URL)?.replace(/\/+$/, '')
    if (!baseUrl && !legacyUrl) throw new UsageError('provide --base-url and/or --legacy-url (or BASE_URL/LEGACY_URL)')
    fixturesDir = resolveFromRepo(cli.get('fixtures-dir') ?? defaultHttpFixturesDir())
    outDir = resolveFromRepo(cli.get('out') ?? join(artifactsDir(), 'screenshots'))
    viewport = parseViewport(cli.get('viewport') ?? '1366x768', 'viewport')
    arenaViewport = parseViewport(cli.get('arena-viewport') ?? '1920x1080', 'arena-viewport')
    arenaSlugs = cli.getList('arena').length > 0 ? cli.getList('arena') : ARENA_SLUGS
    threshold = cli.has('threshold') ? Number(cli.get('threshold')) : 0.5
    if (!Number.isFinite(threshold) || threshold < 0 || threshold > 100) {
      throw new UsageError('--threshold must be a percentage between 0 and 100')
    }
    timeoutMs = intOption(cli, 'timeout', 30_000, 1_000, 300_000)
    selected = cli.getList('routes')
  } catch (error) {
    if (error instanceof UsageError) setupError('screenshots', '', error.message, { json })
    throw error
  }

  const target = [baseUrl, legacyUrl].filter(Boolean).join(' vs ')

  let index: HttpFixtureEntry[]
  try {
    index = await loadHttpIndex(fixturesDir)
  } catch (error) {
    setupError('screenshots', target, (error as Error).message, { json })
  }

  if (selected.length > 0) {
    const unknown = selected.filter((route) => !index.some((entry) => entry.slug === route))
    if (unknown.length > 0) {
      setupError('screenshots', target, `unknown route(s): ${unknown.join(', ')}`, { json })
    }
  }

  const htmlEntries = index.filter((entry) => entry.kind === 'html')
  const entries = htmlEntries.filter((entry) => selected.length === 0 || selected.includes(entry.slug))
  if (entries.length === 0) {
    setupError('screenshots', target, 'no HTML fixture routes selected (error/non-html routes are skipped)', { json })
  }

  const skipped = index.filter((entry) => entry.kind !== 'html')
  const notes: string[] = []
  if (skipped.length > 0) {
    notes.push(`skipped non-HTML fixture routes: ${skipped.map((entry) => `${entry.slug} (${entry.kind})`).join(', ')}`)
  }

  let executablePath: string
  let libsDir: string | undefined
  try {
    executablePath = findChromium(cli.get('chromium') ?? process.env.CHROMIUM_PATH)
    libsDir = findExtraLibs(cli.get('chromium-libs'))
  } catch (error) {
    setupError('screenshots', target, (error as Error).message, { json })
  }

  let browser: Browser
  try {
    browser = await launchBrowser(executablePath, libsDir)
  } catch (error) {
    const message = (error as Error).message
    const libHint = /libatk|libgbm|shared libraries/i.test(message)
      ? [
          'Chromium failed to start because shared libraries are missing on this host.',
          'Options: (a) install the Chromium shared libs, (b) point CHROMIUM_LIBS at a directory',
          'containing them (e.g. an extracted Playwright libs tree), or (c) run this script inside',
          'the mcr.microsoft.com/playwright:v1.61.1-noble image (it ships the browser + libs).',
        ].join(' ')
      : ''
    setupError('screenshots', target, `failed to launch Chromium (${executablePath}): ${message}`, {
      json,
      notes: libHint ? [libHint] : [],
    })
  }

  notes.unshift(`chromium: ${executablePath}`)
  if (libsDir) notes.push(`chromium libs: ${libsDir}`)
  notes.push(`artefacts: ${outDir}`)
  notes.push(`threshold: ${threshold}% differing pixels per image`)

  const checks: CheckResult[] = []
  const sides: { label: 'base' | 'legacy'; url: string }[] = []
  if (baseUrl) sides.push({ label: 'base', url: baseUrl })
  if (legacyUrl) sides.push({ label: 'legacy', url: legacyUrl })

  try {
    for (const entry of entries) {
      const variants: { suffix: string; viewport: { width: number; height: number } }[] = [
        { suffix: `${viewport.width}x${viewport.height}`, viewport },
      ]
      if (arenaSlugs.includes(entry.slug)) {
        variants.push({ suffix: `${arenaViewport.width}x${arenaViewport.height}`, viewport: arenaViewport })
      }

      for (const variant of variants) {
        const name = `${entry.slug} @${variant.suffix}`
        const shots = new Map<'base' | 'legacy', { path: string; status: number; bytes: number }>()
        let page: Page | null = null
        try {
          for (const side of sides) {
            page = await browser.newPage()
            const label = `${variant.suffix}`
            const outputPath = join(outDir, side.label, `${entry.slug}__${variant.suffix}.png`)
            const result = await capture(page, `${side.url}${entry.path}`, variant.viewport, outputPath, timeoutMs)
            shots.set(side.label, { path: outputPath, ...result })
            await page.close()
            page = null
            if (result.status !== entry.status) {
              checks.push({
                name,
                path: `${side.label} ${entry.path}`,
                status: 'fail',
                detail: `HTTP ${result.status} != expected ${entry.status} (screenshot ${label})`,
              })
            }
          }
        } catch (error) {
          if (page) await page.close().catch(() => undefined)
          checks.push({
            name,
            path: entry.path,
            status: 'fail',
            detail: `capture failed: ${(error as Error).message}`,
          })
          continue
        }

        if (sides.length === 1) {
          const shot = shots.get(sides[0]!.label)!
          checks.push({
            name,
            path: `${sides[0]!.label} ${entry.path}`,
            status: 'pass',
            detail: `captured ${formatBytes(shot.bytes)} → ${shot.path}`,
          })
          continue
        }

        const baseShot = shots.get('base')!
        const legacyShot = shots.get('legacy')!
        try {
          const basePng = decodePng(new Uint8Array(await Bun.file(baseShot.path).arrayBuffer()))
          const legacyPng = decodePng(new Uint8Array(await Bun.file(legacyShot.path).arrayBuffer()))
          const stats = diffImages(legacyPng, basePng, 0)
          const withinThreshold = !stats.dimensionMismatch && stats.diffPercent <= threshold
          if (!withinThreshold) {
            const diffPng = renderDiffImage(legacyPng, basePng, 0)
            const diffPath = join(outDir, 'diff', `${entry.slug}__${variant.suffix}.png`)
            await Bun.write(diffPath, encodePngRgba(legacyPng.width, legacyPng.height, diffPng))
            checks.push({
              name,
              path: `${entry.path} (legacy vs base)`,
              status: 'fail',
              detail: stats.dimensionMismatch
                ? `dimension mismatch: ${legacyPng.width}x${legacyPng.height} vs ${basePng.width}x${basePng.height}`
                : `${stats.diffPixels} px differ (${stats.diffPercent}% > threshold ${threshold}%), max delta ${stats.maxChannelDelta}; diff → ${diffPath}`,
              stats: stats as unknown as Record<string, unknown>,
            })
          } else {
            checks.push({
              name,
              path: `${entry.path} (legacy vs base)`,
              status: 'pass',
              detail: `${stats.diffPixels} px differ (${stats.diffPercent}% ≤ ${threshold}%), max delta ${stats.maxChannelDelta}`,
              stats: stats as unknown as Record<string, unknown>,
            })
          }
        } catch (error) {
          checks.push({
            name,
            path: entry.path,
            status: 'fail',
            detail: `pixel diff failed: ${(error as Error).message}`,
          })
        }
      }
    }
  } finally {
    await browser.close().catch(() => undefined)
  }

  const report = buildReport({
    suite: 'screenshots',
    target,
    startedAt,
    checks,
    notes,
  })
  finish(report, { json, diff: false, verbose, color })
}

main().catch((error) => {
  process.stderr.write(`screenshots: unexpected error\n${(error as Error).stack ?? error}\n`)
  process.exit(2)
})
