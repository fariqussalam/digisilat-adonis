/**
 * Admin HTTP flows — real server in a subprocess, own seeded temp database.
 *
 * Three acceptance groups (task P2):
 *  1. the seven Phase 2 pages are byte-identical to the legacy fixtures
 *     (CSRF token masked exactly like the verify harness),
 *  2. every mutation answers the legacy **302** with the exact redirect target
 *     and produces the legacy DB effects (tournament/kategori/peserta/official,
 *     bulk groups, logo upload, seed/:id, delete-data),
 *  3. after all mutations are rolled back/removed, the same seven pages still
 *     match the fixtures — proving the write paths did not corrupt read state.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import {
  ADMIN_PARITY_ROUTES,
  createTempApp,
  execWrite,
  fixtureBody,
  fixtureMeta,
  normaliseHtml,
  openSession,
  PNG_BYTES,
  postForm,
  postMultipart,
  queryAll,
  queryOne,
  redirectPath,
  REPO_ROOT,
  startAdminServer,
  type AdminServer,
  type Session,
  type TempApp,
} from './helpers'

let app: TempApp
let server: AdminServer
let session: Session

beforeAll(async () => {
  app = createTempApp()
  server = await startAdminServer(app.dbFile)
  session = await openSession(server.baseUrl)
})

afterAll(async () => {
  await server?.stop()
  app?.close()
})

async function expectFixtureParity(): Promise<void> {
  for (const route of ADMIN_PARITY_ROUTES) {
    const meta = fixtureMeta(route.slug)
    const response = await fetch(`${server.baseUrl}${route.path}`)
    const body = normaliseHtml(await response.text())
    expect({ slug: route.slug, status: response.status }).toEqual({ slug: route.slug, status: meta.status })
    expect({ slug: route.slug, contentType: response.headers.get('content-type') }).toEqual({
      slug: route.slug,
      contentType: meta.headers['content-type'],
    })
    if (body !== fixtureBody(route.slug)) {
      throw new Error(`${route.slug} differs from the legacy fixture`)
    }
  }
}

describe('GET parity (Phase 2 pages)', () => {
  it('serves the seven admin pages byte-identically to the legacy fixtures', async () => {
    await expectFixtureParity()
  })
})

describe('TournamentController mutations', () => {
  let createdId = 0

  it('POST /tournament/save → 302 /tournament and inserts the row', async () => {
    const response = await postForm(server.baseUrl, '/tournament/save', session, {
      nama: 'Admin HTTP Turnamen',
      tempat: 'Bandung',
      waktu: '2026',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/tournament')

    const row = queryOne<{ id: number; is_active: number; jadwal_generated: number }>(
      app.dbFile,
      "SELECT id, is_active, jadwal_generated FROM tournament WHERE nama = 'Admin HTTP Turnamen'",
    )!
    expect(row).toBeTruthy()
    expect(row.is_active).toBe(0)
    expect(row.jadwal_generated).toBe(0)
    createdId = row.id
  })

  it('POST /tournament/update → 302 /tournament and updates the row', async () => {
    const response = await postForm(server.baseUrl, '/tournament/update', session, {
      id: String(createdId),
      nama: 'Admin HTTP Ubah',
      tempat: 'Surabaya',
      waktu: '2027',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/tournament')

    const row = queryOne<{ nama: string; tempat: string }>(
      app.dbFile,
      'SELECT nama, tempat FROM tournament WHERE id = ?',
      createdId,
    )!
    expect(row.nama).toBe('Admin HTTP Ubah')
    expect(row.tempat).toBe('Surabaya')
  })

  it('keeps the current logo when url_logo_* are posted (edit form, no file)', async () => {
    const response = await postForm(server.baseUrl, '/tournament/update', session, {
      id: '5',
      nama: 'Pra Porda 2021',
      tempat: 'Jakarta ',
      waktu: '21 - 28 Januari 2021',
      url_logo_1: '/uploads/logo_1_Pra_Porda_2021.png',
      url_logo_2: '/uploads/logo_2_Pra_Porda_2021.jpeg',
    })
    expect(response.status).toBe(302)

    const row = queryOne<{ logo_1: string; logo_2: string }>(
      app.dbFile,
      'SELECT logo_1, logo_2 FROM tournament WHERE id = 5',
    )!
    expect(row.logo_1).toBe('/uploads/logo_1_Pra_Porda_2021.png')
    expect(row.logo_2).toBe('/uploads/logo_2_Pra_Porda_2021.jpeg')
  })

  it('uploads logo_1 to public/uploads/<12-char-id>-<clientName> and serves it at /uploads', async () => {
    const filename = 'admin-test-logo.png'
    const response = await postMultipart(
      server.baseUrl,
      '/tournament/update',
      session,
      { id: '6', nama: 'POMNAS 2021', tempat: 'Makassar, Sulawesi Selatan', waktu: '29 Maret - 4 April 2021' },
      { field: 'logo_1', filename, bytes: PNG_BYTES, type: 'image/png' },
    )
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/tournament')

    const row = queryOne<{ logo_1: string | null }>(
      app.dbFile,
      'SELECT logo_1 FROM tournament WHERE id = 6',
    )!
    expect(row.logo_1).toMatch(new RegExp(`^/uploads/[A-Za-z0-9]{12}-${filename}$`))

    const uploadedName = row.logo_1!.split('/').pop()!
    const uploadedPath = join(REPO_ROOT, 'public', 'uploads', uploadedName)
    expect(existsSync(uploadedPath)).toBe(true)

    const served = await fetch(`${server.baseUrl}${row.logo_1}`)
    expect(served.status).toBe(200)
    expect(served.headers.get('content-type')).toBe('image/png')

    // Cleanup: remove the runtime upload and restore the seeded logo value.
    rmSync(uploadedPath, { force: true })
    execWrite(app.dbFile, 'UPDATE tournament SET logo_1 = NULL WHERE id = 6')
  })

  it('POST /tournament/activate → 302 and keeps a single active tournament', async () => {
    const response = await postForm(server.baseUrl, '/tournament/activate', session, { id: String(createdId) })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/tournament')
    expect(queryAll<{ id: number }>(app.dbFile, 'SELECT id FROM tournament WHERE is_active = 1')).toEqual([
      { id: createdId },
    ])

    // Restore the seeded state.
    await postForm(server.baseUrl, '/tournament/activate', session, { id: '5' })
    expect(queryAll<{ id: number }>(app.dbFile, 'SELECT id FROM tournament WHERE is_active = 1')).toEqual([
      { id: 5 },
    ])
  })

  it('GET /tournament/seed/:id → JSON {success:true} and inserts the DTO data', async () => {
    const response = await fetch(`${server.baseUrl}/tournament/seed/${createdId}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8')
    expect(await response.json()).toEqual({ success: true })

    const counts = {
      kontingen: queryOne<{ n: number }>(
        app.dbFile,
        'SELECT count(*) AS n FROM kontingen WHERE tournament_id = ?',
        createdId,
      )!.n,
      kelas: queryOne<{ n: number }>(app.dbFile, 'SELECT count(*) AS n FROM kelas WHERE tournament_id = ?', createdId)!
        .n,
      kategori_seni: queryOne<{ n: number }>(
        app.dbFile,
        'SELECT count(*) AS n FROM kategori_seni WHERE tournament_id = ?',
        createdId,
      )!.n,
      pesilat: queryOne<{ n: number }>(app.dbFile, 'SELECT count(*) AS n FROM pesilat WHERE tournament_id = ?', createdId)!
        .n,
      pesilat_seni: queryOne<{ n: number }>(
        app.dbFile,
        'SELECT count(*) AS n FROM pesilat_seni WHERE tournament_id = ?',
        createdId,
      )!.n,
    }
    expect(counts).toEqual({ kontingen: 34, kelas: 22, kategori_seni: 6, pesilat: 13, pesilat_seni: 18 })
  })

  it('GET /tournament/seed/:missing redirects to /tournament (302)', async () => {
    const response = await fetch(`${server.baseUrl}/tournament/seed/99999`, { redirect: 'manual' })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/tournament')
  })

  it('GET /tournament/delete-data → {success:true} and removes child rows only', async () => {
    const response = await fetch(`${server.baseUrl}/tournament/delete-data?id=${createdId}`)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ success: true })

    for (const table of ['kontingen', 'kelas', 'kategori_seni', 'pesilat', 'pesilat_seni']) {
      expect(
        queryOne<{ n: number }>(app.dbFile, `SELECT count(*) AS n FROM ${table} WHERE tournament_id = ?`, createdId)!.n,
      ).toBe(0)
    }
    expect(queryOne<{ n: number }>(app.dbFile, 'SELECT count(*) AS n FROM tournament WHERE id = ?', createdId)!.n).toBe(
      1,
    )
  })

  it('GET /tournament/delete-data with an unknown id → {success:true} (legacy swallow)', async () => {
    const response = await fetch(`${server.baseUrl}/tournament/delete-data?id=99999`)
    expect(await response.json()).toEqual({ success: true })
  })

  it('POST /tournament/delete → 302 /tournament and removes the tournament', async () => {
    const response = await postForm(server.baseUrl, '/tournament/delete', session, { id: String(createdId) })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/tournament')
    expect(queryOne(app.dbFile, 'SELECT id FROM tournament WHERE id = ?', createdId)).toBeNull()
  })

  it('POST /tournament/update for a missing id → 404 (findOrFail)', async () => {
    const response = await postForm(server.baseUrl, '/tournament/update', session, {
      id: '99999',
      nama: 'Nope',
    })
    expect(response.status).toBe(404)
  })
})

describe('KategoriController mutations', () => {
  let kontingenId = 0
  let seniId = 0

  it('POST /kategori/save → 302 /kategori and inserts a Kontingen', async () => {
    const response = await postForm(server.baseUrl, '/kategori/save', session, {
      nama: 'Kontingen HTTP',
      type: 'KONTINGEN',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/kategori')

    const row = queryOne<{ id: number }>(
      app.dbFile,
      "SELECT id FROM kontingen WHERE nama = 'Kontingen HTTP' AND tournament_id = 5",
    )!
    expect(row.id).toBeGreaterThan(0)
    kontingenId = row.id
  })

  it('POST /kategori/update then /kategori/delete → 302 /kategori each', async () => {
    const updated = await postForm(server.baseUrl, '/kategori/update', session, {
      id: String(kontingenId),
      nama: 'Kontingen HTTP Ubah',
      type: 'KONTINGEN',
    })
    expect(updated.status).toBe(302)
    expect(redirectPath(updated)).toBe('/kategori')
    expect(
      queryOne<{ nama: string }>(app.dbFile, 'SELECT nama FROM kontingen WHERE id = ?', kontingenId)!.nama,
    ).toBe('Kontingen HTTP Ubah')

    const deleted = await postForm(server.baseUrl, '/kategori/delete', session, {
      id: String(kontingenId),
      type: 'KONTINGEN',
    })
    expect(deleted.status).toBe(302)
    expect(redirectPath(deleted)).toBe('/kategori')
    expect(queryOne(app.dbFile, 'SELECT id FROM kontingen WHERE id = ?', kontingenId)).toBeNull()
  })

  it('POST /kategori-seni/save, edit GET, update, GET delete → /kategori', async () => {
    const saved = await postForm(server.baseUrl, '/kategori-seni/save', session, {
      nama: 'Seni HTTP',
      jenis: 'GANDA',
    })
    expect(saved.status).toBe(302)
    expect(redirectPath(saved)).toBe('/kategori')

    const row = queryOne<{ id: number; jenis: string }>(
      app.dbFile,
      "SELECT id, jenis FROM kategori_seni WHERE nama = 'Seni HTTP' AND tournament_id = 5",
    )!
    expect(row.jenis).toBe('GANDA')
    seniId = row.id

    const edit = await fetch(`${server.baseUrl}/kategori-seni/edit/${seniId}`)
    expect(edit.status).toBe(200)
    expect(await edit.text()).toContain('Seni HTTP')

    const updated = await postForm(server.baseUrl, '/kategori-seni/update', session, {
      id: String(seniId),
      nama: 'Seni HTTP Ubah',
      jenis: 'REGU',
    })
    expect(updated.status).toBe(302)
    expect(redirectPath(updated)).toBe('/kategori')
    expect(
      queryOne<{ nama: string; jenis: string }>(
        app.dbFile,
        'SELECT nama, jenis FROM kategori_seni WHERE id = ?',
        seniId,
      ),
    ).toEqual({ nama: 'Seni HTTP Ubah', jenis: 'REGU' })

    const deleted = await fetch(`${server.baseUrl}/kategori-seni/delete/${seniId}`, { redirect: 'manual' })
    expect(deleted.status).toBe(302)
    expect(redirectPath(deleted)).toBe('/kategori')
    expect(queryOne(app.dbFile, 'SELECT id FROM kategori_seni WHERE id = ?', seniId)).toBeNull()
  })

  it('GET /kategori-seni/manual-update → {success:true,count:N}', async () => {
    const response = await fetch(`${server.baseUrl}/kategori-seni/manual-update`)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { success: boolean; count: number }
    expect(body.success).toBe(true)
    expect(typeof body.count).toBe('number')
    expect(body.count).toBeGreaterThan(0)
  })
})

describe('PesertaController mutations', () => {
  let tandingId = 0
  let seniId = 0
  let officialId = 0

  it('POST /peserta/save/tanding (body type) → 302 /peserta/tanding', async () => {
    const response = await postForm(server.baseUrl, '/peserta/save/tanding', session, {
      type: 'tanding',
      nama: 'Pesilat HTTP',
      kelas: '3',
      kontingen: '7',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/peserta/tanding')

    const row = queryOne<{ id: number; kelas_id: number; kontingen_id: number }>(
      app.dbFile,
      "SELECT id, kelas_id, kontingen_id FROM pesilat WHERE nama = 'Pesilat HTTP' AND tournament_id = 5",
    )!
    expect(row.kelas_id).toBe(3)
    expect(row.kontingen_id).toBe(7)
    tandingId = row.id
  })

  it('edit GET renders the row; update and delete → 302 /peserta/tanding', async () => {
    const edit = await fetch(`${server.baseUrl}/peserta/edit/tanding/${tandingId}`)
    expect(edit.status).toBe(200)
    expect(await edit.text()).toContain('Pesilat HTTP')

    const updated = await postForm(server.baseUrl, '/peserta/update/tanding', session, {
      id: String(tandingId),
      type: 'tanding',
      nama: 'Pesilat HTTP Ubah',
      kelas: '5',
      kontingen: '8',
    })
    expect(updated.status).toBe(302)
    expect(redirectPath(updated)).toBe('/peserta/tanding')
    expect(
      queryOne<{ nama: string; kelas_id: number }>(
        app.dbFile,
        'SELECT nama, kelas_id FROM pesilat WHERE id = ?',
        tandingId,
      ),
    ).toEqual({ nama: 'Pesilat HTTP Ubah', kelas_id: 5 })

    const deleted = await postForm(server.baseUrl, '/peserta/delete/tanding', session, {
      id: String(tandingId),
      type: 'tanding',
    })
    expect(deleted.status).toBe(302)
    expect(redirectPath(deleted)).toBe('/peserta/tanding')
    expect(queryOne(app.dbFile, 'SELECT id FROM pesilat WHERE id = ?', tandingId)).toBeNull()
  })

  it('seni save/update/delete use the body type and redirect to /peserta/seni', async () => {
    const saved = await postForm(server.baseUrl, '/peserta/save/seni', session, {
      type: 'seni',
      nama: 'Pesilat Seni HTTP',
      kategoriSeni: '4',
      kontingen: '7',
    })
    expect(saved.status).toBe(302)
    expect(redirectPath(saved)).toBe('/peserta/seni')
    seniId = queryOne<{ id: number }>(
      app.dbFile,
      "SELECT id FROM pesilat_seni WHERE nama = 'Pesilat Seni HTTP'",
    )!.id

    const updated = await postForm(server.baseUrl, '/peserta/update/seni', session, {
      id: String(seniId),
      type: 'seni',
      nama: 'Pesilat Seni HTTP Ubah',
      kategoriSeni: '5',
      kontingen: '8',
    })
    expect(redirectPath(updated)).toBe('/peserta/seni')

    const deleted = await postForm(server.baseUrl, '/peserta/delete/seni', session, {
      id: String(seniId),
      type: 'seni',
    })
    expect(redirectPath(deleted)).toBe('/peserta/seni')
    expect(queryOne(app.dbFile, 'SELECT id FROM pesilat_seni WHERE id = ?', seniId)).toBeNull()
  })

  it('official save/delete redirect to /peserta/official', async () => {
    const saved = await postForm(server.baseUrl, '/peserta/save/official', session, {
      type: 'official',
      nama: 'Official HTTP',
      jabatan: '2',
      kontingen: '7',
    })
    expect(saved.status).toBe(302)
    expect(redirectPath(saved)).toBe('/peserta/official')
    officialId = queryOne<{ id: number }>(
      app.dbFile,
      "SELECT id FROM officials WHERE nama = 'Official HTTP'",
    )!.id

    const deleted = await postForm(server.baseUrl, '/peserta/delete/official', session, {
      id: String(officialId),
      type: 'official',
    })
    expect(redirectPath(deleted)).toBe('/peserta/official')
    expect(queryOne(app.dbFile, 'SELECT id FROM officials WHERE id = ?', officialId)).toBeNull()
  })
})

describe('PesertaController bulk groups', () => {
  it('POST /peserta/save-group/tanding inserts repeated rows (awaited)', async () => {
    const response = await postForm(server.baseUrl, '/peserta/save-group/tanding', session, [
      ['kontingen', '7'],
      ['nama[]', 'Bulk HTTP Satu'],
      ['nama[]', 'Bulk HTTP Dua'],
      ['kelas[]', '3'],
      ['kelas[]', '5'],
    ])
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/peserta/tanding')

    const rows = queryAll<{ nama: string; kelas_id: number }>(
      app.dbFile,
      "SELECT nama, kelas_id FROM pesilat WHERE nama LIKE 'Bulk HTTP%' ORDER BY id",
    )
    expect(rows).toEqual([
      { nama: 'Bulk HTTP Satu', kelas_id: 3 },
      { nama: 'Bulk HTTP Dua', kelas_id: 5 },
    ])

    execWrite(app.dbFile, "DELETE FROM pesilat WHERE nama LIKE 'Bulk HTTP%'")
  })

  it('POST /peserta/save-group/tanding with a single nama string inserts one row', async () => {
    const response = await postForm(server.baseUrl, '/peserta/save-group/tanding', session, {
      kontingen: '7',
      nama: 'Tunggal HTTP',
      kelas: '3',
    })
    expect(response.status).toBe(302)
    expect(
      queryAll(app.dbFile, "SELECT id FROM pesilat WHERE nama = 'Tunggal HTTP'"),
    ).toHaveLength(1)
    execWrite(app.dbFile, "DELETE FROM pesilat WHERE nama = 'Tunggal HTTP'")
  })

  it('POST /peserta/save-group-seni skips the empty kategori select', async () => {
    const response = await postForm(server.baseUrl, '/peserta/save-group-seni', session, [
      ['kontingen', '7'],
      ['nama[]', 'Seni Bulk Kosong'],
      ['nama[]', 'Seni Bulk Valid'],
      ['kategori[]', ''],
      ['kategori[]', '4'],
    ])
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/peserta/seni')

    const rows = queryAll<{ nama: string; kategori_seni_id: number }>(
      app.dbFile,
      "SELECT nama, kategori_seni_id FROM pesilat_seni WHERE nama LIKE 'Seni Bulk%'",
    )
    expect(rows).toEqual([{ nama: 'Seni Bulk Valid', kategori_seni_id: 4 }])

    execWrite(app.dbFile, "DELETE FROM pesilat_seni WHERE nama LIKE 'Seni Bulk%'")
  })

  it('missing kontingen redirects back to the group form instead of crashing (500 bug)', async () => {
    const response = await postForm(server.baseUrl, '/peserta/save-group/tanding', session, {
      kontingen: '99999',
      nama: 'Tidak Ada',
      kelas: '3',
    })
    expect(response.status).toBe(302)
    expect(redirectPath(response)).toBe('/peserta/create-group/tanding')
    expect(queryAll(app.dbFile, "SELECT id FROM pesilat WHERE nama = 'Tidak Ada'")).toHaveLength(0)

    const seni = await postForm(server.baseUrl, '/peserta/save-group-seni', session, {
      kontingen: '99999',
      nama: 'Tidak Ada',
      kategori: '4',
    })
    expect(seni.status).toBe(302)
    expect(redirectPath(seni)).toBe('/peserta/create-group-seni')
  })
})

describe('GET parity after the mutation round-trip', () => {
  it('still serves the seven admin pages byte-identically', async () => {
    await expectFixtureParity()
  })
})
