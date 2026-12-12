/**
 * Shared browser-test fixtures.
 *
 * `app` boots the real `src/native.ts` on a fresh disposable database for each
 * test: `seeded` uses the fictional example tournament (Piala Contoh, id 5,
 * active), `empty` starts from bare migrations. Choose with
 * `test.use({ appData: 'empty' })`. `baseURL` follows the app, so
 * `page.goto('/tournament')` works.
 */
import './env'
import { test as base, expect, type Page } from '@playwright/test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  REPO_ROOT,
  createEmptyDatabase,
  createTempDatabase,
  startAppServer,
} from '../tests/support/server'

const CSRF_PATH = '/api/v2/csrf'

export interface ApiCall {
  method: string
  url: string
  status: number
}

export interface App {
  readonly baseUrl: string
  /** Temp directory owned by this test (database, uploads, scratch files). */
  readonly dir: string
  /** Direct API command with a fresh CSRF pair: test setup, not UI. */
  command(method: string, path: string, body?: unknown, tournamentId?: number): Promise<Response>
  /** `command` that throws on a non-2xx answer and returns the JSON body. */
  json<T = any>(method: string, path: string, body?: unknown, tournamentId?: number): Promise<T>
  /** GET JSON from the API. */
  get<T = any>(path: string): Promise<T>
}

interface Fixtures {
  appData: 'seeded' | 'empty'
  app: App
  /** Every `/api/` response the default page saw, in order. */
  apiCalls: ApiCall[]
  /** Uncaught page errors on the default page; asserted empty after each test. */
  pageErrors: string[]
}

if (!existsSync(join(REPO_ROOT, 'web', 'dist', 'index.html'))) {
  throw new Error('web/dist is missing: run `bun run web:build` before the browser suite')
}

export const test = base.extend<Fixtures>({
  appData: ['seeded', { option: true }],

  app: async ({ appData }, use) => {
    const database = appData === 'seeded' ? createTempDatabase() : createEmptyDatabase()
    const server = await startAppServer(database.dbFile)
    const baseUrl = server.baseUrl

    async function command(method: string, path: string, body?: unknown, tournamentId?: number) {
      const bootstrap = await fetch(baseUrl + CSRF_PATH)
      const token = ((await bootstrap.json()) as { data: { token: string } }).data.token
      const cookie = bootstrap.headers
        .getSetCookie()
        .map((value) => value.split(';')[0])
        .find((value) => value?.startsWith('csrf-secret='))
      if (!cookie) throw new Error('missing csrf cookie')
      return fetch(baseUrl + path, {
        method,
        headers: {
          accept: 'application/json',
          'x-csrf-token': token,
          cookie,
          ...(tournamentId ? { 'x-tournament-id': String(tournamentId) } : {}),
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
    }

    try {
      await use({
        baseUrl,
        dir: database.dir,
        command,
        async json<T = any>(method: string, path: string, body?: unknown, tournamentId?: number): Promise<T> {
          const response = await command(method, path, body, tournamentId)
          if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
          return (await response.json()) as T
        },
        async get<T = any>(path: string): Promise<T> {
          const response = await fetch(baseUrl + path, { headers: { accept: 'application/json' } })
          if (!response.ok) throw new Error(`GET ${path}: ${response.status}`)
          return (await response.json()) as T
        },
      })
    } finally {
      await server.stop()
      database.close()
    }
  },

  baseURL: async ({ app }, use) => {
    await use(app.baseUrl)
  },

  apiCalls: async ({ page }, use) => {
    const calls: ApiCall[] = []
    page.on('response', (response) => {
      const url = new URL(response.url())
      if (url.pathname.startsWith('/api/')) {
        calls.push({ method: response.request().method(), url: url.pathname, status: response.status() })
      }
    })
    await use(calls)
  },

  pageErrors: [
    async ({ page }, use) => {
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(String(error)))
      await use(errors)
      expect(errors, 'uncaught errors in the page').toEqual([])
    },
    { auto: true },
  ],
})

export { expect }

/** Accept every confirm/alert on this page (the app confirms destructive actions). */
export function acceptDialogs(page: Page): void {
  page.on('dialog', (dialog) => void dialog.accept())
}

/** Wait until a matching API call has been observed. */
export async function expectCall(calls: ApiCall[], method: string, url: string | RegExp, status = 200) {
  await expect
    .poll(() =>
      calls.some(
        (call) =>
          call.method === method &&
          call.status === status &&
          (typeof url === 'string' ? call.url === url : url.test(call.url)),
      ),
      { message: `${method} ${url} → ${status}` },
    )
    .toBe(true)
}

/** The DataTable row that holds the `Edit <name>` link. */
export function rowOf(page: Page, name: string) {
  return page.getByRole('row').filter({ has: page.locator(`[aria-label="Edit ${name}"]`) })
}
