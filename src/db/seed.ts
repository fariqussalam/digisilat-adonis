/**
 * `bun run db:seed [--force]` — reset the runtime DB from the golden seed.
 *
 * The golden seed is `fixtures/legacy/db/digisilat.seed.sqlite` (26 migrations
 * applied, deterministic). Seeding is just the importer with the documented
 * default source/target, so tests, the oracle and a fresh checkout always get
 * exactly the same cleaned DB (row ids included).
 *
 * Without `--force` an existing `data/digisilat.sqlite` is not overwritten;
 * `bun run db:reset` is the convenience alias that passes `--force`.
 */
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { config } from '../config'
import { importDatabase } from './import'

interface SeedOptions {
  force: boolean
  from: string
  out: string
  report: string
}

export function parseSeedArgs(argv: string[]): SeedOptions {
  const options: SeedOptions = {
    force: false,
    from: resolve(config.paths.fixtures, 'db', 'digisilat.seed.sqlite'),
    out: config.paths.dbFile,
    report: resolve(config.paths.data, 'migration_report.json'),
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    const [flag, inline] = arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, undefined]
    const take = () => inline ?? argv[++i]
    if (flag === '--force' || flag === '-f') options.force = true
    else if (flag === '--from') options.from = resolve(take()!)
    else if (flag === '--out') options.out = resolve(take()!)
    else if (flag === '--report') options.report = resolve(take()!)
    else if (flag === '--help' || flag === '-h') {
      console.log('usage: bun run db:seed [--force] [--from PATH] [--out PATH] [--report PATH]')
      process.exit(0)
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  return options
}

export function main(): void {
  const options = parseSeedArgs(process.argv.slice(2))
  if (existsSync(options.out) && !options.force) {
    console.error(
      `[db:seed] ${options.out} already exists. Re-run with --force to reset it from the golden seed.`,
    )
    process.exit(1)
  }
  const result = importDatabase({
    from: options.from,
    out: options.out,
    report: options.report,
  })
  console.log(
    `[db:seed] reset ${options.out} from ${options.from} (${result.report.dropped_count ?? 0} legacy rows dropped, see ${result.reportPath})`,
  )
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error('[db:seed] failed:', error)
    process.exit(1)
  }
}
