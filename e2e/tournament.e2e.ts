/**
 * Admin workflow on the seeded example tournament: tournaments, categories,
 * participants, draws and schedules through the built React app.
 * Ported from tests/modules/tournament-browser.test.ts (Puppeteer).
 */
import { expect, expectCall, rowOf, test } from './fixtures'


test('creates, edits and deletes without a document reload', async ({ page, apiCalls }) => {
  await page.goto('/')
  await expect(rowOf(page, 'Piala Contoh')).toBeVisible()
  await page.evaluate(() => {
    ;(globalThis as { __spaMarker?: string }).__spaMarker = 'kept'
  })

  await page.locator('a[href="/turnamen/baru"]').click()
  await page.locator('#nama').fill('Turnamen Browser')
  await page.locator('#tempat').fill('Jakarta')
  await page.locator('#waktu').fill('Besok')
  await page.locator('button[type=submit]').click()
  const created = rowOf(page, 'Turnamen Browser')
  await expect(created).toBeVisible()
  await expect(page).toHaveURL(/\/$/)
  // No full document reload: the marker set before navigation survives.
  expect(await page.evaluate(() => (globalThis as { __spaMarker?: string }).__spaMarker)).toBe('kept')
  await expectCall(apiCalls, 'POST', '/api/turnamen', 201)

  await page.getByLabel('Edit Turnamen Browser').click()
  await page.locator('#tempat').fill('Bandung')
  await page.locator('button[type=submit]').click()
  await expect(created).toContainText('Bandung')
  await expectCall(apiCalls, 'PATCH', /^\/api\/turnamen\/\d+$/)

  await page.reload()
  await expect(created).toContainText('Bandung')

  await page.getByLabel('Hapus Turnamen Browser').click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByText('Turnamen Browser')).toHaveCount(0)
  await expectCall(apiCalls, 'DELETE', /^\/api\/turnamen\/\d+$/)
})

test('keeps an open edit bound to its own tournament when another tab edits a different one', async ({ page, app }) => {
  const other = await page.context().newPage()
  await other.goto('/')
  await expect(rowOf(other, 'Piala Kedua')).toBeVisible()

  // Tab A opens tournament 5's edit form and types a change, not yet saved.
  await page.goto('/turnamen/5/edit')
  await page.locator('#tempat').fill('Jakarta Pusat')

  // Tab B edits tournament 6 while A's form is still open.
  await other.goto('/turnamen/6/edit')
  await other.locator('#tempat').fill('Bekasi')
  await other.locator('button[type=submit]').click()
  await expect(rowOf(other, 'Piala Kedua')).toContainText('Bekasi')

  // A saves: the PATCH must target 5 only, never 6.
  await page.locator('button[type=submit]').click()
  await expect(rowOf(page, 'Piala Contoh')).toContainText('Jakarta Pusat')

  // B's list keeps its own change and does not pick up A's.
  await other.reload()
  await expect(rowOf(other, 'Piala Kedua')).toContainText('Bekasi')
  await expect(rowOf(other, 'Piala Kedua')).not.toContainText('Jakarta Pusat')

  const list = await app.get<{ data: { tournaments: Array<{ id: number; tempat: string | null }> } }>('/api/turnamen')
  expect(list.data.tournaments.find((row) => row.id === 5)?.tempat).toBe('Jakarta Pusat')
  expect(list.data.tournaments.find((row) => row.id === 6)?.tempat).toBe('Bekasi')
  const detail = await app.get<{ data: { tournament: { tempat: string | null } } }>('/api/turnamen/5')
  expect(detail.data.tournament.tempat).toBe('Jakarta Pusat')
})

test('manages kategori and kategori seni', async ({ page, apiCalls }) => {
  await page.goto('/turnamen/5/kategori')
  await expect(page.getByText('Daftar Kontingen')).toBeVisible()

  await page.locator('button.js-kategori-create[data-type="KONTINGEN"]').click()
  await page.locator('#kategori-dialog-nama').fill('Kontingen Browser')
  await page.locator('.modal-content button[type=submit]').click()
  await page.getByPlaceholder('Cari kontingen…').fill('Kontingen Browser')
  await expect(page.getByLabel('Edit Kontingen Browser')).toBeVisible()
  await expectCall(apiCalls, 'POST', '/api/turnamen/5/categories', 201)

  await page.getByLabel('Edit Kontingen Browser').click()
  await page.locator('#kategori-dialog-nama').fill('Kontingen Browser Edit')
  await page.locator('.modal-content button[type=submit]').click()
  await page.getByPlaceholder('Cari kontingen…').fill('Kontingen Browser Edit')
  await expect(page.getByLabel('Edit Kontingen Browser Edit')).toBeVisible()
  await expectCall(apiCalls, 'PATCH', /^\/api\/turnamen\/5\/categories\/[A-Z]+\/\d+$/)

  await page.getByLabel('Hapus Kontingen Browser Edit').click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByText('Kontingen Browser Edit')).toHaveCount(0)
  await expectCall(apiCalls, 'DELETE', /^\/api\/turnamen\/5\/categories\/[A-Z]+\/\d+$/)

  await page.goto('/turnamen/5/kategori-seni/create')
  await page.locator('#nama').fill('Seni Browser Uji')
  await page.locator('#jenis').selectOption('GANDA')
  await page.locator('button[type=submit]').click()
  await page.getByPlaceholder('Cari kategori seni…').fill('Seni Browser Uji')
  await expect(page.getByLabel('Hapus Seni Browser Uji')).toBeVisible()
  await page.getByLabel('Hapus Seni Browser Uji').click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByText('Seni Browser Uji')).toHaveCount(0)
})

test('manages individual and group participants and officials', async ({ page, apiCalls }) => {
  await page.goto('/turnamen/5/peserta/tanding')
  await expect(page.getByText('Atlet 2', { exact: true })).toBeVisible()
  await page.locator('a[href="/turnamen/5/peserta/create/tanding"]').click()
  await page.locator('#nama').fill('Peserta Browser')
  await page.locator('select[name=kelas]').selectOption('3')
  await page.locator('select[name=kontingen]').selectOption('7')
  await page.locator('button[type=submit]').click()
  await page.getByPlaceholder('Cari peserta…').fill('Peserta Browser')
  await expect(page.getByLabel('Edit Peserta Browser')).toBeVisible()
  await expectCall(apiCalls, 'POST', '/api/turnamen/5/participants/tanding', 201)

  await page.getByLabel('Edit Peserta Browser').click()
  await page.locator('#nama').fill('Peserta Browser Edit')
  await page.locator('button[type=submit]').click()
  await page.getByPlaceholder('Cari peserta…').fill('Peserta Browser Edit')
  await expect(page.getByLabel('Edit Peserta Browser Edit')).toBeVisible()
  await expectCall(apiCalls, 'PATCH', /^\/api\/turnamen\/5\/participants\/tanding\/\d+$/)

  await page.getByLabel('Hapus Peserta Browser Edit').click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByText('Peserta Browser Edit')).toHaveCount(0)
  await expectCall(apiCalls, 'DELETE', /^\/api\/turnamen\/5\/participants\/tanding\/\d+$/)

  // Group tanding: two members, one kontingen, one request.
  await page.goto('/turnamen/5/peserta/create-group/tanding')
  await page.locator('select[name=kontingen]').selectOption('7')
  await page.locator('#nama-1').fill('Massal Browser Satu')
  await page.locator('#item-1').selectOption('3')
  await page.locator('button.btn-dark').click()
  await page.locator('#nama-2').fill('Massal Browser Dua')
  await page.locator('#item-2').selectOption('5')
  await page.locator('button[form=peserta-group-form]').click()
  await page.getByPlaceholder('Cari peserta…').fill('Massal Browser')
  await expect(page.getByLabel('Edit Massal Browser Satu')).toBeVisible()
  await expect(page.getByLabel('Edit Massal Browser Dua')).toBeVisible()
  await expectCall(apiCalls, 'POST', '/api/turnamen/5/participants/groups/tanding', 201)

  await page.goto('/turnamen/5/peserta/seni')
  await expect(page.getByText('Seni 4', { exact: true })).toBeVisible()
  await page.locator('a[href="/turnamen/5/peserta/create/seni"]').click()
  await page.locator('#nama').fill('Seni Browser')
  await page.locator('select[name=kategoriSeni]').selectOption('4')
  await page.locator('select[name=kontingen]').selectOption('7')
  await page.locator('button[type=submit]').click()
  await page.getByPlaceholder('Cari peserta seni…').fill('Seni Browser')
  await expect(page.getByLabel('Hapus Seni Browser')).toBeVisible()
  await expectCall(apiCalls, 'POST', '/api/turnamen/5/participants/seni', 201)
  await page.getByLabel('Hapus Seni Browser').click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByText('Seni Browser')).toHaveCount(0)

  // An official with only a name (nullable relations).
  await page.goto('/turnamen/5/peserta/official')
  await expect(page.getByText('Daftar Official')).toBeVisible()
  await page.locator('a[href="/turnamen/5/peserta/create/official"]').click()
  await page.locator('#nama').fill('Official Browser')
  await page.locator('button[type=submit]').click()
  await page.getByPlaceholder('Cari official…').fill('Official Browser')
  await expect(page.getByLabel('Hapus Official Browser')).toBeVisible()
  await expectCall(apiCalls, 'POST', '/api/turnamen/5/participants/official', 201)
  await page.getByLabel('Hapus Official Browser').click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByText('Official Browser')).toHaveCount(0)
})

test('draws and locks a tanding class, then makes a first seni draw', async ({ page, app, apiCalls }) => {
  // A separate tournament has no schedule, so its draw can be created safely.
  const id = (await app.json('POST', '/api/turnamen', { nama: 'Undian Contoh', tempat: 'Jakarta', waktu: '2026' })).data.tournament.id as number
  const kontingen = (await app.json('POST', `/api/turnamen/${id}/categories`, { type: 'KONTINGEN', nama: 'Tim Undian' })).data.kategori.id as number
  const kelas = (await app.json('POST', `/api/turnamen/${id}/categories`, { type: 'KELAS', nama: 'Kelas Undian' })).data.kategori.id as number
  for (const nama of ['Andi', 'Bela', 'Cici', 'Deni']) {
    await app.json('POST', `/api/turnamen/${id}/participants/tanding`, { nama, kontingen_id: kontingen, kelas_id: kelas })
  }

  await page.goto(`/turnamen/${id}/undian/tanding`)
  await page.locator('select#kelas-filter').selectOption(String(kelas))
  await expect(page.getByText('Daftar Pesilat')).toBeVisible()
  await page.locator('button.js-undian-undi').click()
  await page.locator('.modal-footer button.btn-primary').click()
  await expect(page.getByRole('dialog', { name: 'Undi peserta' })).toHaveCount(0)
  await expectCall(apiCalls, 'POST', `/api/turnamen/${id}/draws`)

  // The lock button appears once the refreshed screen has the draw.
  await page.getByRole('button', { name: 'Kunci Undian' }).click()
  await expect(page.getByText('Undian Dikunci')).toBeVisible()
  await expectCall(apiCalls, 'POST', /^\/api\/turnamen\/\d+\/draws\/\d+\/lock$/)
  await page.reload()
  await expect(page.getByText('Undian Dikunci')).toBeVisible()

  const download = page.waitForEvent('download')
  await page.getByText('Export To Excel').click()
  expect((await download).suggestedFilename()).toMatch(/^Bagan-.*[.]xlsx$/)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.bracket-print')).toBeVisible()
  await expect(page.locator('#sidebar')).toBeHidden()
  await page.emulateMedia({ media: 'screen' })

  // Seni permits the first draw before a draw record exists.
  const seni = (await app.json('POST', `/api/turnamen/${id}/categories`, { type: 'SENI', nama: 'Seni Undian', jenis: 'TUNGGAL' })).data.kategori.id as number
  for (const nama of ['Hana', 'Indah']) {
    await app.json('POST', `/api/turnamen/${id}/participants/seni`, { nama, kontingen_id: kontingen, kategori_seni_id: seni })
  }
  await page.goto(`/turnamen/${id}/undian/seni`)
  await page.locator('select#kategori-filter').selectOption(String(seni))
  await expect(page.locator('button.js-undian-undi')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Kunci Undian' })).toHaveCount(0)
  const drawUrl = `/api/turnamen/${id}/draws`
  const drawsBefore = apiCalls.filter((call) => call.method === 'POST' && call.url === drawUrl && call.status === 200).length
  await page.locator('button.js-undian-undi').click()
  await page.locator('.modal-footer button.btn-primary').click()
  await expect(page.getByRole('button', { name: 'Kunci Undian' })).toBeVisible()
  expect(apiCalls.filter((call) => call.method === 'POST' && call.url === drawUrl && call.status === 200)).toHaveLength(drawsBefore + 1)
})

test('edits and resets tanding and seni schedules', async ({ page, apiCalls }) => {
  await page.goto('/turnamen/5/pertandingan/jadwal/tanding')
  await expect(page.getByText('Daftar Pertandingan')).toBeVisible()

  await page.getByRole('button', { name: 'Atur' }).first().click()
  await page.locator('#nomor_partai').fill('55')
  await page.locator('#nomor_gelanggang').selectOption('2')
  await page.locator('.modal-content button[type=submit]').click()
  await expect(page.locator('#nomor_partai')).toHaveCount(0)
  await expectCall(apiCalls, 'PATCH', /^\/api\/turnamen\/5\/schedules\/tanding\/matches\/\d+$/)

  await page.goto('/turnamen/5/cetak/tanding?nomor=2')
  await expect(page.locator('tbody td:nth-child(2)').filter({ hasText: /^55$/ }).first()).toBeVisible()
  await page.goto('/turnamen/5/pertandingan/jadwal/tanding')

  await page.getByRole('button', { name: 'Reset Gelanggang' }).click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expect(page.getByText('Setup Gelanggang')).toBeVisible()
  await expectCall(apiCalls, 'POST', '/api/turnamen/5/schedules/tanding/reset')

  await page.locator('#jumlah_gelanggang').selectOption('2')
  await page.getByRole('button', { name: 'Buat Gelanggang' }).click()
  await expect(page.getByText('Gelanggang 1').first()).toBeVisible()
  await expectCall(apiCalls, 'PATCH', '/api/turnamen/5/schedules/tanding/settings')

  await page.goto('/turnamen/5/pertandingan/jadwal/seni')
  await page.getByRole('button', { name: 'Atur' }).first().click()
  await page.locator('#nomor_penampil').fill('9')
  await page.locator('#nomor_pool').selectOption('1')
  await page.locator('.modal-content button[type=submit]').click()
  await expect(page.locator('#nomor_penampil')).toHaveCount(0)
  await expectCall(apiCalls, 'PATCH', /^\/api\/turnamen\/5\/schedules\/seni\/matches\/\d+$/)

  await page.goto('/turnamen/5/cetak/seni?nomor=1')
  await expect(page.locator('tbody td:nth-child(2)').filter({ hasText: /^9$/ }).first()).toBeVisible()
  await page.goto('/turnamen/5/pertandingan/jadwal/seni')

  await page.getByRole('button', { name: 'Reset Nomor Penampil' }).click()
  await page.getByRole('button', { name: 'Ya', exact: true }).click()
  await expectCall(apiCalls, 'POST', '/api/turnamen/5/schedules/seni/reset-penampil')
})
