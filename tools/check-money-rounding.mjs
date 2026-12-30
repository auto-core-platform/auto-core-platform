#!/usr/bin/env node
/**
 * Fails on new own money rounding in web and API (AUT-4788).
 *
 * Exit codes: 0 counts match the baseline, 1 a count moved, 2 usage/setup error.
 */
import fs from 'node:fs'
import {
  BASELINE_FILE,
  SIDES,
  analyzeSide,
  compareWithBaseline,
  formatFindings,
  loadBaseline,
  toBaselineJson,
} from './money-rounding-lib.mjs'
import { parseCheckOptions } from './parse-cli-options.mjs'

const USAGE = `Usage: node tools/check-money-rounding.mjs [options]

  --side <web|api>     Check one side only (default: both)
  --baseline <file>    Committed baseline (default: ${BASELINE_FILE})
  --root <dir>         Repository root to scan (default: .)
  --update-baseline    Write the current counts; refuses to raise a count of an existing baseline
`

const ARG_SPEC = {
  boolean: { '--update-baseline': 'updateBaseline' },
  value: { '--side': 'side', '--baseline': 'baselinePath', '--root': 'rootDir' },
  defaults: { updateBaseline: false, side: 'all', baselinePath: BASELINE_FILE, rootDir: '.' },
}

function fail(message, code) {
  console.error(message)
  process.exit(code)
}

function updateBaseline(options, files, sides) {
  const previous = loadBaseline(options.baselinePath)
  const grown = compareWithBaseline(files, previous, sides).filter((finding) => finding.count > finding.limit)
  if (fs.existsSync(options.baselinePath) && grown.length > 0) fail(formatFindings(grown), 1)
  fs.writeFileSync(options.baselinePath, toBaselineJson(files, previous, sides))
  console.log(`money rounding baseline written (${files.length} files).`)
}

function main() {
  const options = parseCheckOptions(process.argv.slice(2), ARG_SPEC, USAGE, ['baselinePath', 'rootDir'])
  if (options.side !== 'all' && !(options.side in SIDES)) fail(USAGE, 2)
  const sides = options.side === 'all' ? Object.keys(SIDES) : [options.side]
  const files = sides.flatMap((side) => analyzeSide(options.rootDir, side))
  if (options.updateBaseline) return updateBaseline(options, files, sides)
  if (!fs.existsSync(options.baselinePath)) fail(`Missing baseline ${options.baselinePath}.`, 2)
  const findings = compareWithBaseline(files, loadBaseline(options.baselinePath), sides)
  if (findings.length > 0) fail(formatFindings(findings), 1)
  console.log(`money rounding check passed (${files.length} files at their baseline).`)
}

main()
