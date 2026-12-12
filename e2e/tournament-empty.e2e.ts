/**
 * Phase 1 tournament checks from an empty database with synthetic files:
 * validation keeps input, logos upload/keep/replace, cancelled delete, and two
 * tabs that cannot delete or edit the wrong tournament.
 * Ported from tests/modules/logo-browser.test.ts (Puppeteer).
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { acceptDialogs, expect, rowOf, test } from './fixtures'

test.use({ appData: 'empty' })

function png(base64: string): Uint8Array {
  return new Uint8Array(Buffer.from(base64, 'base64'))
}

const FIRST_PNG = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a5sAAAAASUVORK5CYII=')
const SECOND_PNG = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADUlEQVQIHWP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC')

test('retains invalid input, keeps and replaces logos, and cancels deletion', async ({ page, app }) => {
  const firstFile = join(app.dir, 'first.png')
  const secondFile = join(app.dir, 'second.png')
  writeFileSync(firstFile, FIRST_PNG)
  writeFileSync(secondFile, SECOND_PNG)
  const logoBytes = async () => {
    const src = await page.locator('img[alt="Logo 1"]').getAttribute('src')
    if (!src) throw new Error('logo URL missing')
    return { src, bytes: new Uint8Array(await (await fetch(new URL(src, app.baseUrl))).arrayBuffer()) }
  }
  const editLink = page.getByLabel('Edit Turnamen Sintetis')

  // A blank name is rejected and every typed value stays in the form.
  await page.goto('/tournament/create')
  await page.locator('#nama').fill('   ')
  await page.locator('#tempat').fill('Tempat Uji')
  await page.locator('#waktu').fill('2026')
  await page.locator('button[type=submit]').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/tournament\/create$/)
  await expect(page.locator('#nama')).toHaveValue('   ')
  await expect(page.locator('#tempat')).toHaveValue('Tempat Uji')
  await expect(page.locator('#waktu')).toHaveValue('2026')

  await page.locator('#nama').fill('Turnamen Sintetis')
  await page.locator('button[type=submit]').click()
  await editLink.click()
  await page.locator('input[name=logo_1]').setInputFiles(firstFile)
  await page.locator('button[type=submit]').click()

  await editLink.click()
  await expect(page.locator('img[alt="Logo 1"]')).toBeVisible()
  const original = await logoBytes()
  expect(original.bytes).toEqual(FIRST_PNG)

  // Saving without a new file keeps the logo.
  await page.locator('button[type=submit]').click()
  await editLink.click()
  await expect(page.locator('img[alt="Logo 1"]')).toHaveAttribute('src', original.src)

  // Replacing it serves the new bytes from a new URL.
  await page.locator('button[data-name=logo_1]').click()
  await page.locator('input[name=logo_1]').setInputFiles(secondFile)
  await page.locator('button[type=submit]').click()
  await editLink.click()
  await expect(page.locator('img[alt="Logo 1"]')).not.toHaveAttribute('src', original.src)
  const replacement = await logoBytes()
  expect(replacement.bytes).toEqual(SECOND_PNG)

  // Cancelling the confirm keeps the tournament, also after reload.
  await page.goto('/tournament')
  let prompt = ''
  page.once('dialog', (dialog) => {
    prompt = dialog.message()
    void dialog.dismiss()
  })
  await page.getByLabel('Hapus Turnamen Sintetis').click()
  await expect.poll(() => prompt).toContain('menghapus')
  await expect(editLink).toBeVisible()
  await page.reload()
  await expect(editLink).toBeVisible()
})

test('isolates two tournaments across tabs, clear, reload and delete', async ({ page }) => {
  const tab = page
  const other = await page.context().newPage()
  acceptDialogs(tab)
  acceptDialogs(other)

  for (const name of ['Piala Contoh', 'Piala Kedua']) {
    await tab.goto('/tournament/create')
    await tab.locator('#nama').fill(name)
    await tab.locator('#tempat').fill('Tangerang')
    await tab.locator('#waktu').fill('2026')
    await tab.locator('button[type=submit]').click()
    await expect(rowOf(tab, name)).toBeVisible()
  }
  const a = rowOf(tab, 'Piala Contoh')
  const b = rowOf(tab, 'Piala Kedua')
  const otherA = rowOf(other, 'Piala Contoh')
  const otherB = rowOf(other, 'Piala Kedua')

  await other.goto('/tournament')
  await expect(otherA.locator('.btn-danger')).toBeVisible()
  await a.locator('.btn-primary').click()
  await expect(a.locator('.badge')).toBeVisible()

  // The stale tab still offers delete for the now-active tournament; the server refuses.
  await otherA.locator('.btn-danger').click()
  await expect(other.getByRole('alert')).toContainText('aktif')

  // Sample data can be added once.
  await a.locator('.btn-outline-primary').click()
  await expect(tab.getByText('Data contoh ditambahkan.')).toBeVisible()
  await a.locator('.btn-outline-primary').click()
  await expect(tab.getByRole('alert')).toContainText('sudah memiliki data')

  // A's edit form stays bound to A even after B becomes active elsewhere.
  await a.locator('a').first().click()
  await tab.locator('#tempat').fill('Tangerang Selatan')
  await other.reload()
  await otherB.locator('.btn-primary').click()
  await expect(otherB.locator('.badge')).toBeVisible()
  await tab.locator('button[type=submit]').click()
  await expect(a).toBeVisible()
  await tab.reload()
  await expect(b.locator('.badge')).toBeVisible()
  await expect(a).toContainText('Tangerang Selatan')
  await expect(b).not.toContainText('Selatan')

  // Clearing A empties its entries; deleting A leaves B intact.
  await a.locator('.btn-outline-danger').click()
  await expect(tab.getByText('Data turnamen dikosongkan.')).toBeVisible()
  await a.locator('.btn-danger').click()
  await expect(a).toHaveCount(0)
  await tab.reload()
  await expect(b.locator('.badge')).toBeVisible()
  await expect(a).toHaveCount(0)
})
