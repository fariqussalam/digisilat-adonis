'use strict'
/*
 * capture-services.js - capture service-layer results WITHOUT HTTP.
 *
 * This answers the audit question "can we get JSON/DB-level oracle data by
 * calling the legacy services directly?". Yes: AdonisJS 4's Ignitor exposes
 * `fire()`, which registers providers/aliases and preloads start/* exactly
 * like server.js does, but does not start an HTTP listener. After that the
 * global `use()` resolver can instantiate the app's own services, which run
 * against a private copy of the seeded SQLite database.
 *
 * Run inside the harness container:
 *   docker exec -w /work/legacy <container> node /harness/capture-services.js /out
 *
 * The copy is created at /work/database/digisilat-services.sqlite and selected
 * through DB_DATABASE (config/database.js reads DB_DATABASE, NOT the
 * DB_FILENAME value present in .env - that variable is dead config).
 *
 * Read-only methods only: this script never mutates the seeded state.
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const OUT_ROOT = process.argv[2] || '/out'
const APP_ROOT = process.env.LEGACY_APP_ROOT || '/work/legacy'
const DB_COPY_NAME = 'digisilat-services'

function maskVolatile (value) {
  if (typeof value === 'string') {
    return /^20(2[5-9]|[3-9]\d)-\d\d-\d\d[T ]/.test(value) ? '__CAPTURE_TIME__' : value
  }
  if (Array.isArray(value)) return value.map(maskVolatile)
  if (value && typeof value === 'object') {
    const out = {}
    for (const key of Object.keys(value)) out[key] = maskVolatile(value[key])
    return out
  }
  return value
}

function writeFixture (dir, name, value) {
  const body = JSON.stringify(maskVolatile(value), null, 2) + '\n'
  fs.writeFileSync(path.join(dir, name + '.json'), body)
  return { name, bytes: Buffer.byteLength(body), sha256: crypto.createHash('sha256').update(body).digest('hex') }
}

async function main () {
  const sourceDb = path.join(APP_ROOT, 'database', 'digisilat.sqlite')
  const copyDb = path.join(APP_ROOT, 'database', DB_COPY_NAME + '.sqlite')
  fs.copyFileSync(sourceDb, copyDb)
  process.env.DB_DATABASE = DB_COPY_NAME
  process.env.NODE_ENV = process.env.NODE_ENV || 'development'
  if (!process.env.APP_KEY) throw new Error('APP_KEY env var is required')

  // Requiring fold installs the global `use()` resolver used by app modules.
  const fold = require(path.join(APP_ROOT, 'node_modules', '@adonisjs', 'fold'))
  const { Ignitor } = require(path.join(APP_ROOT, 'node_modules', '@adonisjs', 'ignitor'))

  await new Ignitor(fold).appRoot(APP_ROOT).fire()
  console.log('[capture-services] app booted without HTTP listener (ignitor.fire())')

  const Database = use('Database')
  const TournamentService = use('App/Services/TournamentService')
  const KategoriService = use('App/Services/KategoriService')
  const PertandinganService = use('App/Services/PertandinganService')
  const TandingService = use('App/Services/TandingService')
  const SeniService = use('App/Services/SeniService')
  const RekapService = use('App/Services/RekapService')

  const activeTournament = await Database.from('tournament').where({ is_active: 1 }).first()
  if (!activeTournament) throw new Error('no active tournament in seed DB')
  const tournamentId = activeTournament.id
  console.log('[capture-services] active tournament id=' + tournamentId)

  const outDir = path.join(OUT_ROOT, 'services')
  fs.rmSync(outDir, { recursive: true, force: true })
  fs.mkdirSync(outDir, { recursive: true })

  /*
   * [name, fn, required]
   *
   * rekap-medali is optional: with the committed seed data the legacy
   * implementation throws "Cannot read property 'medali' of undefined"
   * (GET /pertandingan/rekap-medali returns 500 for the same reason). That is
   * a genuine legacy behaviour, recorded in _errors.json rather than turned
   * into a committed golden payload.
   */
  const jobs = [
    ['tournament-list', () => new TournamentService().getTournamentList(), true],
    ['kategori-list', () => new KategoriService().getKategoriList(tournamentId), true],
    ['kelas-list', () => new KategoriService().getKelasList(tournamentId), true],
    ['kontingen-list', () => new KategoriService().getKontingenList(tournamentId), true],
    ['kategori-seni-list', () => new KategoriService().getKategoriSeniList(tournamentId), true],
    ['pertandingan-list', () => new PertandinganService().getPertandinganList({ kelas: null, nomor_gelanggang: null }, tournamentId, true), true],
    ['tanding-pertandingan-data-13', () => new TandingService().getPertandinganData(13), true],
    ['seni-pertandingan-data-5', () => new SeniService().getPertandinganData(5), true],
    ['rekap-medali', () => new RekapService().getRekapMedali(tournamentId), false],
    ['rekap-juara-kelas-3', () => new RekapService().getRekapJuara(3, tournamentId), true]
  ]

  const summary = []
  const failures = []
  const errors = []
  for (const [name, fn, required] of jobs) {
    process.stdout.write('[capture-services] ' + name + ' ... ')
    try {
      const value = await fn()
      if (value === undefined || value === null) {
        throw new Error('returned ' + String(value))
      }
      summary.push(writeFixture(outDir, name, value))
      console.log('ok')
    } catch (error) {
      console.log((required ? 'ERROR ' : 'known-error ') + error.message)
      errors.push({ name, required, error: error.message })
      if (required) failures.push({ name, error: error.message })
    }
  }

  fs.writeFileSync(
    path.join(outDir, '_errors.json'),
    JSON.stringify(errors.sort((a, b) => a.name.localeCompare(b.name)), null, 2) + '\n'
  )
  fs.writeFileSync(
    path.join(outDir, '_index.json'),
    JSON.stringify(summary.sort((a, b) => a.name.localeCompare(b.name)), null, 2) + '\n'
  )

  try { await Database.close() } catch (error) { /* older lucid may not expose close */ }

  if (failures.length) {
    console.error('[capture-services] FAILURES: ' + JSON.stringify(failures, null, 2))
    process.exit(1)
  }
  console.log('[capture-services] captured ' + summary.length + ' fixtures -> ' + outDir)
}

main().catch((error) => {
  console.error('[capture-services] fatal:', error)
  process.exit(1)
})
