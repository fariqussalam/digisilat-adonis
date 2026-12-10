'use strict'
/*
 * capture-meta.js - write stable provenance for a fixture capture.
 *
 * Output /out/meta.json contains no timestamps (so it is diff-friendly when
 * committed); the volatile capture time goes to /out/.capture.json instead.
 *
 * Run inside the harness container:
 *   docker exec -e GIT_SHA=... -e GIT_BRANCH=... node /harness/capture-meta.js /out
 */
const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const OUT_ROOT = process.argv[2] || '/out'
const APP_ROOT = process.env.LEGACY_APP_ROOT || '/app/legacy'
const HARNESS_DIR = process.env.LEGACY_HARNESS_DIR || '/harness'

const APP_PACKAGES = [
  '@adonisjs/framework',
  '@adonisjs/lucid',
  '@adonisjs/ignitor',
  '@adonisjs/shield',
  '@adonisjs/session',
  'sqlite3',
  'socket.io',
  'puppeteer'
]

function readJson (file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    return null
  }
}

function pkgVersion (name) {
  const pkg = readJson(path.join(APP_ROOT, 'node_modules', name, 'package.json'))
  return pkg ? pkg.version : null
}

function sha256File (file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

function main () {
  const appPackage = readJson(path.join(APP_ROOT, 'package.json')) || {}
  const routesManifest = path.join(HARNESS_DIR, 'routes.txt')
  const committedDb = path.join(APP_ROOT, 'database', 'digisilat.sqlite')
  const seedDb = path.join(OUT_ROOT, 'db', 'digisilat.seed.sqlite')

  const meta = {
    generated_by: 'scripts/legacy-harness/capture.sh',
    git: {
      branch: process.env.GIT_BRANCH || null,
      sha: process.env.GIT_SHA || null,
      dirty: process.env.GIT_DIRTY === '1'
    },
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch
    },
    container: {
      image: process.env.LEGACY_IMAGE || null,
      app_root: APP_ROOT
    },
    app: {
      name: appPackage.name,
      version: appPackage.version,
      adonis_version: appPackage['adonis-version'] || null
    },
    dependencies: APP_PACKAGES.reduce((acc, name) => {
      acc[name] = pkgVersion(name)
      return acc
    }, {}),
    harness: {
      socket_io_client: readVersionFromDeps(process.env.LEGACY_HARNESS_DEPS || '/opt/harness-deps'),
      routes_manifest_sha256: fs.existsSync(routesManifest) ? sha256File(routesManifest) : null
    },
    database: {
      configured_file: 'database/digisilat.sqlite',
      committed_sha256: fs.existsSync(committedDb) ? sha256File(committedDb) : null,
      committed_bytes: fs.existsSync(committedDb) ? fs.statSync(committedDb).size : null,
      seed_sha256: fs.existsSync(seedDb) ? sha256File(seedDb) : null,
      seed_bytes: fs.existsSync(seedDb) ? fs.statSync(seedDb).size : null,
      note: 'app runs against a throwaway /work DB: committed DB + pending migrations, then mutated by socket scenarios; db/digisilat.seed.sqlite is the pristine migrated snapshot'
    }
  }

  fs.mkdirSync(OUT_ROOT, { recursive: true })
  fs.writeFileSync(path.join(OUT_ROOT, 'meta.json'), JSON.stringify(meta, null, 2) + '\n')
  fs.writeFileSync(
    path.join(OUT_ROOT, '.capture.json'),
    JSON.stringify({ captured_at: new Date().toISOString() }, null, 2) + '\n'
  )
  console.log('[capture-meta] wrote meta.json (node ' + process.version + ')')
}

function readVersionFromDeps (dir) {
  const pkg = readJson(path.join(dir, 'node_modules', 'socket.io-client', 'package.json'))
  return pkg ? pkg.version : null
}

main()
