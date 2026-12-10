#!/usr/bin/env bun
/**
 * Re-render a saved `--json` suite report in human form.
 * Used by scripts/verify.sh so each suite can be archived as JSON while still
 * giving readable terminal output (including the first-diff context).
 *
 *   bun scripts/verify/lib/render-report.ts report.json [--diff] [--verbose]
 */

import { printHuman, useColor, type SuiteReport } from './report'

const path = process.argv[2]
if (!path) {
  process.stderr.write('usage: bun scripts/verify/lib/render-report.ts <report.json> [--diff] [--verbose]\n')
  process.exit(2)
}

const report = (await Bun.file(path).json()) as SuiteReport
printHuman(report, {
  diff: process.argv.includes('--diff'),
  verbose: process.argv.includes('--verbose'),
  color: useColor(),
})
