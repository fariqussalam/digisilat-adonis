/**
 * Categories and registration from an empty database: individual and group
 * entries, a failed group save that keeps every row, edit/delete, and forms
 * opened under tournament A that save only into A, never into B.
 * Ported from tests/modules/registration-browser.test.ts (Puppeteer).
 */
import { expect, test } from './fixtures'

test.use({ appData: 'empty' })

test('creates categories and participants, reports errors and keeps each form on its own tournament', async ({ page, app }) => {
  const a = (await app.json('POST', '/api/turnamen', { nama: 'Piala Contoh', tempat: 'Jakarta', waktu: '2026' })).data.tournament.id as number
  const b = (await app.json('POST', '/api/turnamen', { nama: 'Piala Kedua', tempat: 'Bandung', waktu: '2026' })).data.tournament.id as number

  await page.goto(`/turnamen/${a}/kategori`)
  for (const [type, name] of [['KONTINGEN', 'Garuda'], ['KELAS', 'A Putra'], ['JABATAN', 'Pelatih']] as const) {
    await page.locator(`button.js-kategori-create[data-type="${type}"]`).click()
    await page.locator('#kategori-dialog-nama').fill(name)
    await page.locator('.modal-content button[type=submit]').click()
    await expect(page.getByLabel(`Edit ${name}`)).toBeVisible()
  }
  await page.goto(`/turnamen/${a}/kategori-seni/create`)
  await page.locator('#nama').fill('Tunggal Contoh')
  await page.locator('#jenis').selectOption('TUNGGAL')
  await page.locator('button[type=submit]').click()
  await expect(page.getByLabel('Edit Tunggal Contoh')).toBeVisible()

  const categories = await app.get(`/api/turnamen/${a}/categories`)
  const first = (type: string) => String(categories.data.typeList.find((item: any) => item.type === type).list[0].id)
  const kontingen = first('KONTINGEN')
  const kelas = first('KELAS')
  const jabatan = first('JABATAN')
  const seni = String(categories.data.kategoriSeniList[0].id)

  for (const [type, name, field, id] of [
    ['tanding', 'Ani', 'kelas', kelas],
    ['seni', 'Citra', 'kategoriSeni', seni],
    ['official', 'Dina', 'jabatan', jabatan],
  ] as const) {
    await page.goto(`/turnamen/${a}/peserta/create/${type}`)
    await page.locator('#nama').fill(name)
    await page.locator(`select[name=${field}]`).selectOption(id)
    await page.locator('select[name=kontingen]').selectOption(kontingen)
    await page.locator('button[type=submit]').click()
    await expect(page.getByLabel(`Edit ${name}`)).toBeVisible()
  }

  // Group tanding: a missing class fails without saving either row or losing names.
  await page.goto(`/turnamen/${a}/peserta/create-group/tanding`)
  await page.locator('select[name=kontingen]').selectOption(kontingen)
  const names = page.locator('input[name=nama]')
  await names.first().fill('Budi')
  await page.locator('button.btn-dark').click()
  await names.nth(1).fill('Eka')
  await page.locator('button[form=peserta-group-form]').click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(names.first()).toHaveValue('Budi')
  await expect(names.nth(1)).toHaveValue('Eka')
  for (const select of await page.locator('select[name=kelas]').all()) await select.selectOption(kelas)
  await page.locator('button[form=peserta-group-form]').click()
  await expect(page.getByLabel('Edit Budi')).toBeVisible()
  await expect(page.getByLabel('Edit Eka')).toBeVisible()

  // Group seni, then edit and delete one member.
  await page.goto(`/turnamen/${a}/peserta/create-group-seni`)
  await page.locator('select[name=kontingen]').selectOption(kontingen)
  await names.first().fill('Fani')
  await page.locator('select[name=kategori]').first().selectOption(seni)
  await page.locator('button.btn-dark').click()
  await names.nth(1).fill('Gita')
  await page.locator('select[name=kategori]').nth(1).selectOption(seni)
  await page.locator('button[form=peserta-group-form]').click()
  await expect(page.getByLabel('Edit Fani')).toBeVisible()
  await expect(page.getByLabel('Edit Gita')).toBeVisible()
  await page.getByLabel('Edit Fani').click()
  await page.locator('#nama').fill('Fani Edit')
  await page.locator('button[type=submit]').click()
  await page.getByLabel('Hapus Fani Edit').click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByLabel('Edit Fani Edit')).toHaveCount(0)
  await page.reload()
  await expect(page.getByLabel('Edit Gita')).toBeVisible()

  // A form opened under A saves into A only: B's official list stays empty.
  await page.goto(`/turnamen/${a}/peserta/create/official`)
  await page.locator('#nama').fill('Tidak Boleh Pindah')
  await page.locator('button[type=submit]').click()
  await expect(page.getByLabel('Edit Tidak Boleh Pindah')).toBeVisible()
  expect((await app.get(`/api/turnamen/${b}/participants/official`)).data.officialList).toEqual([])

  // Same for a category dialog: the save lands in A, and B's categories stay empty.
  await page.goto(`/turnamen/${a}/kategori`)
  await page.locator('button.js-kategori-create[data-type="KONTINGEN"]').click()
  await page.locator('#kategori-dialog-nama').fill('Kontingen Milik A')
  await page.locator('.modal-content button[type=submit]').click()
  await expect(page.getByLabel('Edit Kontingen Milik A')).toBeVisible()
  const bCategories = await app.get(`/api/turnamen/${b}/categories`)
  expect(bCategories.data.typeList.flatMap((item: any) => item.list)).toEqual([])
})
