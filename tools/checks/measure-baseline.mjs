#!/usr/bin/env node
/**
 * Runs one scenario several times and prints median, fastest and slowest run.
 * Usage: npm run check:baseline -- <scenario> [runs]
 */
import { appendFileSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { buildCheckCommand } from './check-catalog.mjs'
import { runCommand } from './run-check.mjs'

const GUARD_SPECS = [
  'scripts/backend-ci-eslint.spec.ts',
  'src/prisma/tenant-isolation-raw-sql.spec.ts',
  'src/permissions/legacy-role-comparisons.spec.ts',
]

/** Scenario -> check and arguments. The workflow check-baseline.yaml runs all of them. */
export const SCENARIOS = Object.freeze({
  'lint-one-file': ['api-lint', 'src/permissions/authorization-lock.ts'],
  'lint-five-files': [
    'api-lint',
    'src/permissions/authorization-lock.ts',
    'src/health.controller.ts',
    'src/site/site-default-mark.ts',
    'src/hr/hr-attendance-lock.ts',
    'src/inventory/catalog-item-numbers.ts',
  ],
  'types-api': ['api-types'],
  'types-api-one-checker': ['api-types', '--checkers', '1'],
  'types-spec': ['api-types-spec'],
  'types-spec-one-checker': ['api-types-spec', '--checkers', '1'],
  'types-web': ['web-types', '--force'],
  'test-api-guards': ['api-test', ...GUARD_SPECS],
  'test-web-one-file': ['web-test', 'src/agents-md.test.ts'],
  'fallow-audit': ['fallow'],
})

export function median(values) {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const seconds = (ms) => (ms / 1000).toFixed(1)

export function formatRow(scenario, runs) {
  const times = runs.map((run) => run.durationMs)
  const peak = Math.max(...runs.map((run) => run.peakMemoryMb ?? 0))
  const exitCodes = [...new Set(runs.map((run) => run.exitCode))].join(', ')
  const cells = [
    scenario,
    runs.length,
    seconds(median(times)),
    seconds(Math.min(...times)),
    seconds(Math.max(...times)),
    peak,
    exitCodes,
  ]
  return `| ${cells.join(' | ')} |`
}

export const TABLE_HEAD = [
  '| Scenario | Runs | Median (s) | Fastest (s) | Slowest (s) | Peak memory (MB) | Exit code |',
  '|---|---:|---:|---:|---:|---:|---:|',
].join('\n')

async function main([scenario, runCount = '3']) {
  const [name, ...args] = SCENARIOS[scenario] ?? []
  if (!name) throw new Error(`Usage: npm run check:baseline -- <${Object.keys(SCENARIOS).join('|')}> [runs]`)
  const command = buildCheckCommand(name, args)
  const runs = []
  for (let index = 0; index < Number(runCount); index += 1) runs.push(await runCommand(command))
  const table = `${TABLE_HEAD}\n${formatRow(scenario, runs)}\n`
  console.log(table)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table)
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exit(2)
  })
}
