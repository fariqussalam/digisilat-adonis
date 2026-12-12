/**
 * Live scoring across separate browser contexts (one per role, like separate
 * devices) on the seeded example tournament: a Tanding judge's point survives a
 * reload, and a Seni score reaches the public display only after publication.
 * Ported from tests/realtime/live-browser.test.ts (Puppeteer).
 */
import type { BrowserContext, Page } from '@playwright/test'
import { expect, test } from './fixtures'

test('runs Tanding roles and publishes a Seni score to a separate display', async ({ browser, app }) => {
  const contexts: BrowserContext[] = []
  const open = async (path: string): Promise<Page> => {
    const context = await browser.newContext({ baseURL: app.baseUrl, viewport: { width: 1280, height: 900 } })
    contexts.push(context)
    const page = await context.newPage()
    await page.goto(path)
    return page
  }

  try {
    const admin = await open('/turnamen/5/tanding/gelanggang/1')
    await admin.locator('button[data-id="13"]').first().click()
    await expect(admin.locator('button[data-id="13"][data-status="BELUM_DIMULAI"]').first()).toBeVisible()

    const judge = await open('/turnamen/5/tanding/gelanggang/1/juri')
    await open('/turnamen/5/tanding/gelanggang/1/dewan')
    await open('/turnamen/5/tanding/gelanggang/1/display')
    await judge.locator('.js-tanding-juri-modal-submit').click()
    await judge.locator('.js-tanding-juri-tombol[data-sudut="merah"][data-poin="1"]').click()
    const redTotal = judge.locator('.js-tanding-juri__nilai-total[data-sudut="merah"]')
    await expect(redTotal).toHaveText('1')
    await judge.reload()
    await expect(redTotal).toHaveText('1')

    const seniAdmin = await open('/turnamen/5/seni/pool/1')
    // The pool page lists performance 4 in two sections; use the first, as before.
    await seniAdmin.locator('button[data-id="4"]').first().click()
    await expect(seniAdmin.locator('button[data-id="4"][data-status="BELUM_DIMULAI"]').first()).toBeVisible()
    const display = await open('/turnamen/5/seni/pool/1/display')
    const dewan = await open('/turnamen/5/seni/pool/1/dewan')

    // Before publication the display's data carries no judge scores.
    const loader = await app.get('/api/turnamen/5/live/seni/pools/1/display')
    expect(loader.data.initialPayload.dewanJuri).toBeUndefined()

    await dewan.locator('.js-seni-pengumuman-skor').click()
    const total = display.locator('.total-skor')
    await expect(total).toHaveText('300')
    await display.reload()
    await expect(total).toHaveText('300')
  } finally {
    for (const context of contexts) await context.close()
  }
})
