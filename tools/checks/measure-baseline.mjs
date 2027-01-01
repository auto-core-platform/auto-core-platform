#!/usr/bin/env node
/**
 * Runs one scenario several times and prints the first run (no saved state of the tool) apart from the later ones.
 * Usage: npm run check:baseline -- <scenario> [runs]
 */
import { appendFileSync } from 'node:fs'
import { buildCheckCommand } from './check-catalog.mjs'
import { isMain } from './is-main.mjs'
import { runCommand } from './run-check.mjs'

const GUARD_SPECS = [
  'scripts/backend-ci-eslint.spec.ts',
  'src/prisma/tenant-isolation-raw-sql.spec.ts',
  'src/permissions/legacy-role-comparisons.spec.ts',
]

const ESLINT_SPECS = [
  'scripts/eslint-architecture.spec.ts',
  'scripts/eslint-fast-config.spec.ts',
  'scripts/eslint-production-files.spec.ts',
]

const FIVE_FILES = [
  'src/permissions/authorization-lock.ts',
  'src/health.controller.ts',
  'src/site/site-default-mark.ts',
  'src/hr/hr-attendance-lock.ts',
  'src/inventory/catalog-item-numbers.ts',
]

/** Scenario -> check and arguments. The workflow check-baseline.yaml runs all of them. */
export const SCENARIOS = Object.freeze({
  'lint-one-file': ['api-lint', 'src/permissions/authorization-lock.ts'],
  'lint-five-files': ['api-lint', ...FIVE_FILES],
  'lint-fast-five-files': ['api-lint-fast', ...FIVE_FILES],
  'lint-fast-all': ['api-lint-fast', '{src,test,scripts}/**/*.ts'],
  'format-all': ['api-format', 'src/**/*.ts', '!src/**/*.spec.ts', '!src/**/*.spec.support.ts'],
  'types-api': ['api-types'],
  'types-api-four-checkers': ['api-types', '--checkers', '4'],
  'types-spec': ['api-types-spec'],
  'types-spec-four-checkers': ['api-types-spec', '--checkers', '4'],
  'types-web': ['web-types', '--force'],
  'test-api-guards': ['api-test', ...GUARD_SPECS],
  'test-api-eslint': ['api-test', ...ESLINT_SPECS],
  'test-web-one-file': ['web-test', 'src/agents-md.test.ts'],
  'fallow-audit': ['fallow'],
})

export function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const seconds = (ms) => (ms / 1000).toFixed(1)

export function formatRow(scenario, [first, ...later]) {
  const peak = Math.max(...[first, ...later].map((run) => run.peakMemoryMb ?? 0))
  const laterMedian = later.length > 0 ? seconds(median(later.map((run) => run.durationMs))) : '-'
  const exitCodes = [...new Set([first, ...later].map((run) => run.exitCode))].join(', ')
  return `| ${[scenario, seconds(first.durationMs), laterMedian, later.length, peak, exitCodes].join(' | ')} |`
}

export const TABLE_HEAD = [
  '| Scenario | First run (s) | Later runs, median (s) | Later runs | Peak memory (MB) | Exit code |',
  '|---|---:|---:|---:|---:|---:|',
].join('\n')

export function parseArguments([scenario, runCount = '3']) {
  const [name, ...args] = Object.hasOwn(SCENARIOS, scenario ?? '') ? SCENARIOS[scenario] : []
  if (!name || !/^[1-9]\d?$/.test(runCount)) {
    throw new Error(`Usage: npm run check:baseline -- <${Object.keys(SCENARIOS).join('|')}> [runs, 1 to 99]`)
  }
  return { scenario, command: buildCheckCommand(name, args), runCount: Number(runCount) }
}

async function measureRuns(command, runCount) {
  const runs = []
  while (runs.length < runCount) {
    // A reused result has no time and no memory. The settings for local runs also apply in the CI workflow that measures them.
    const run = await runCommand({ ...command, reusePass: false }, { env: { ...command.env, ...process.env } })
    if (run.interrupted) throw new Error('Interrupted, no result.')
    runs.push(run)
  }
  return runs
}

async function main(argv) {
  const { scenario, command, runCount } = parseArguments(argv)
  const runs = await measureRuns(command, runCount)
  const table = `${TABLE_HEAD}\n${formatRow(scenario, runs)}\n`
  console.log(table)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table)
  // A check that failed or crashed says nothing about its usual time.
  if (runs.some((run) => run.exitCode !== 0)) process.exitCode = 1
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exitCode = 2
  })
}
