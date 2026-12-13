import './env'
import { test as base, expect, type Page } from '@playwright/test'
import {
  createEmptyDatabase,
  createTempDatabase,
  startAppServer,
} from '../tests/support/server'

export interface ApiCall {
  method: string
  url: string
  status: number
}

export interface App {
  readonly baseUrl: string
  readonly dir: string
  command(method: string, path: string, body?: unknown): Promise<Response>
  json<T = any>(method: string, path: string, body?: unknown): Promise<T>
  get<T = any>(path: string): Promise<T>
}

interface Fixtures {
  appData: 'seeded' | 'empty'
  app: App
  apiCalls: ApiCall[]
  pageErrors: string[]
}

export const test = base.extend<Fixtures>({
  appData: ['seeded', { option: true }],

  app: async ({ appData }, use) => {
    const database = appData === 'seeded' ? createTempDatabase() : createEmptyDatabase()
    const server = await startAppServer(database.dbFile)
    const baseUrl = server.baseUrl

    async function command(method: string, path: string, body?: unknown) {
      return fetch(baseUrl + path, {
        method,
        headers: {
          accept: 'application/json',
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
        async json<T = any>(method: string, path: string, body?: unknown): Promise<T> {
          const response = await command(method, path, body)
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

export function rowOf(page: Page, name: string) {
  return page.getByRole('row').filter({ has: page.locator(`[aria-label="Edit ${name}"]`) })
}
