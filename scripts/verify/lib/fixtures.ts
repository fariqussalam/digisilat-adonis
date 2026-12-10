/**
 * Fixture lookup helpers.
 *
 * All fixtures are committed under `fixtures/legacy/` and are READ-ONLY for the
 * verify harness. Runners never write into that tree; regenerating fixtures is
 * the legacy harness's job (`scripts/legacy-harness/capture.sh`).
 */

import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'

export interface HttpFixtureEntry {
  slug: string
  path: string
  status: number
  kind: 'html' | 'error' | 'non-html'
  bytes: number | null
  sha256: string | null
}

export interface HttpFixtureMeta {
  path: string
  status: number
  kind: 'html' | 'error' | 'non-html'
  headers: Record<string, string>
  body_captured?: boolean
  bytes?: number
  sha256?: string
  note?: string
}

export interface HttpResponseFixture {
  entry: HttpFixtureEntry
  meta: HttpFixtureMeta
  body: string | null
  dir: string
}

export interface ServiceFixtureEntry {
  name: string
  bytes: number
  sha256: string
}

export interface SocketFixtureEntry {
  name: string
  emit: string
  receive: string
}

export interface SocketFixture {
  query: Record<string, unknown>
  emit: { event: string; payload: unknown }
  receive: { event: string; payload: unknown }
}

export interface ServiceErrorFixture {
  name: string
  required: boolean
  error: string
}

/** Repository root, derived from this file's location (`scripts/verify/lib`). */
export const REPO_ROOT = resolve(import.meta.dir, '../../..')

export function defaultHttpFixturesDir(): string {
  return join(REPO_ROOT, 'fixtures/legacy/http')
}

export function defaultServiceFixturesDir(): string {
  return join(REPO_ROOT, 'fixtures/legacy/services')
}

export function defaultSocketFixturesDir(): string {
  return join(REPO_ROOT, 'fixtures/legacy/socket')
}

export function defaultDbDir(): string {
  return join(REPO_ROOT, 'fixtures/legacy/db')
}

export function artifactsDir(): string {
  return join(REPO_ROOT, 'scripts/verify/.artifacts')
}

export function resolveFromRepo(value: string): string {
  return isAbsolute(value) ? value : resolve(REPO_ROOT, value)
}

export async function readJsonFile<T>(path: string): Promise<T> {
  const file = Bun.file(path)
  if (!(await file.exists())) {
    throw new Error(`missing JSON file: ${path}`)
  }
  try {
    return (await file.json()) as T
  } catch (error) {
    throw new Error(`invalid JSON in ${path}: ${(error as Error).message}`)
  }
}

export async function readTextFile(path: string): Promise<string> {
  const file = Bun.file(path)
  if (!(await file.exists())) {
    throw new Error(`missing file: ${path}`)
  }
  return file.text()
}

export function fileExists(path: string): boolean {
  return existsSync(path)
}

export async function loadHttpIndex(fixturesDir: string): Promise<HttpFixtureEntry[]> {
  const index = await readJsonFile<HttpFixtureEntry[]>(join(fixturesDir, '_index.json'))
  if (!Array.isArray(index) || index.length === 0) {
    throw new Error(`${join(fixturesDir, '_index.json')} is empty or not an array`)
  }
  return [...index].sort((a, b) => a.slug.localeCompare(b.slug))
}

export async function loadHttpFixtures(
  fixturesDir: string,
  entries?: readonly HttpFixtureEntry[],
): Promise<HttpResponseFixture[]> {
  const index = entries ?? (await loadHttpIndex(fixturesDir))
  const fixtures: HttpResponseFixture[] = []
  for (const entry of index) {
    const dir = join(fixturesDir, entry.slug)
    const meta = await readJsonFile<HttpFixtureMeta>(join(dir, 'meta.json'))
    let body: string | null = null
    if (meta.kind === 'html') {
      const bodyPath = join(dir, 'body.html')
      if (!(await Bun.file(bodyPath).exists())) {
        throw new Error(`fixture ${entry.slug} is kind=html but ${bodyPath} is missing`)
      }
      body = await Bun.file(bodyPath).text()
    }
    fixtures.push({ entry, meta, body, dir })
  }
  return fixtures
}

export async function loadServiceIndex(dir: string): Promise<ServiceFixtureEntry[]> {
  const index = await readJsonFile<ServiceFixtureEntry[]>(join(dir, '_index.json'))
  return [...index].sort((a, b) => a.name.localeCompare(b.name))
}

export async function loadServiceErrors(dir: string): Promise<ServiceErrorFixture[]> {
  const path = join(dir, '_errors.json')
  if (!(await Bun.file(path).exists())) return []
  return readJsonFile<ServiceErrorFixture[]>(path)
}

export async function loadSocketIndex(dir: string): Promise<SocketFixtureEntry[]> {
  const index = await readJsonFile<SocketFixtureEntry[]>(join(dir, '_index.json'))
  return [...index].sort((a, b) => a.name.localeCompare(b.name))
}

export async function loadSocketFixture(dir: string, name: string): Promise<SocketFixture> {
  return readJsonFile<SocketFixture>(join(dir, `${name}.json`))
}
