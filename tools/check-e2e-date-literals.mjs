#!/usr/bin/env node
/**
 * Hard-coded calendar date guard for backend e2e specs (AUT-995).
 *
 * Exit codes: 0 counts match the baseline, 1 a count moved or a new file holds dates, 2 usage/setup error.
 */
import fs from 'node:fs'
import { parseCheckOptions } from './parse-cli-options.mjs'
import {
  BASELINE_FILE,
  CHECK_FILE,
  analyzeFiles,
  baselineEntries,
  compareWithBaseline,
  formatFindings,
  loadBaseline,
  toBaselineJson,
} from './e2e-date-literals-lib.mjs'

const USAGE = `Usage: node tools/check-e2e-date-literals.mjs [options]

  --baseline <file>    Committed baseline (default: tools/e2e-date-literals-baseline.json)
  --root <dir>         Repository root to scan (default: repo root)
  --update-baseline    Rewrite the baseline with the current counts and exit 0
`

const ARG_SPEC = {
  boolean: { '--update-baseline': 'updateBaseline' },
  value: { '--baseline': 'baselinePath', '--root': 'rootDir' },
  defaults: { updateBaseline: false, baselinePath: BASELINE_FILE, rootDir: '.' },
}

function summarize(files) {
  const counted = baselineEntries(files)
  const literals = counted.reduce((sum, [, count]) => sum + count, 0)
  const exempt = files.filter((file) => file.exempt && file.count > 0).length
  return `${counted.length} spec(s) hold ${literals} hard-coded date literal(s), ${exempt} exempt`
}

/** Baseline paths whose allowed count changed, with the before and after value. */
function baselineMoves(before, after) {
  const paths = [...new Set([...before.keys(), ...after.keys()])].sort()
  const count = (map, file) => map.get(file) ?? 0
  return paths
    .filter((file) => count(before, file) !== count(after, file))
    .map((file) => ({ file, from: count(before, file), to: count(after, file) }))
}

/** Prints every moved count, so a grown baseline is never an accident. */
function printBaselineDiff(before, after) {
  const moves = baselineMoves(before, after)
  for (const move of moves) {
    console.log(`  ${move.to > move.from ? '+' : '-'} ${move.file}: ${move.from} → ${move.to}`)
  }
  const grown = moves.filter((move) => move.to > move.from).length
  if (grown > 0) console.log(`WARNING: ${grown} baseline count(s) grew; that must be a reviewed diff.`)
}

function updateBaseline(options, files) {
  const repairing = fs.existsSync(options.baselinePath)
  const before = loadBaseline(options.baselinePath)
  const after = new Map(baselineEntries(files))
  fs.writeFileSync(options.baselinePath, toBaselineJson(files))
  console.log(`e2e date baseline written: ${summarize(files)}.`)
  if (repairing) printBaselineDiff(before, after)
}

function check(options, files) {
  if (!fs.existsSync(options.baselinePath)) {
    console.error(`Missing baseline ${options.baselinePath}. Run: node ${CHECK_FILE} --update-baseline`)
    process.exit(2)
  }
  const findings = compareWithBaseline(files, loadBaseline(options.baselinePath))
  if (findings.length > 0) {
    console.error(formatFindings(findings))
    process.exit(1)
  }
  console.log(`e2e date guard passed (${summarize(files)}), all counts at their baseline.`)
}

function main() {
  const options = parseCheckOptions(process.argv.slice(2), ARG_SPEC, USAGE, ['baselinePath', 'rootDir'])
  if (process.env.CI === 'true' && options.updateBaseline) {
    console.error('Refusing --update-baseline in CI.')
    process.exit(2)
  }
  const files = analyzeFiles(options.rootDir)
  if (options.updateBaseline) updateBaseline(options, files)
  else check(options, files)
}

main()
