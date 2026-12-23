import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import {
  UI_SMOKE_PROJECTS,
  discoverUiSmokeSpecs,
  loadShardWeights,
  parseChangedSpecs,
  toTestListEntries,
} from './run-e2e-sharded.mjs'

/**
 * UI burn-in: runs the UI specs a pull request adds or changes ten times each, without retries, on a slowed down page.
 *
 *   node scripts/run-burn-in.mjs plan   picks the specs from BURN_IN_CHANGED_SPECS and writes the job outputs
 *   npm run test:e2e:burn-in            runs BURN_IN_SPECS and writes the job summary (npm puts vite on the PATH)
 */
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const playwrightCli = path.resolve(webRoot, '../../node_modules/@playwright/test/cli.js')
const resultsFile = path.join(webRoot, 'burn-in-results.json')
const DEFAULT_SPEC_WEIGHT = 15
/** Normal test time (seconds, e2e-shard-weights.json) for one burn-in job. Measured in CI: 100 s take 14 minutes, so this is about 9. */
export const BUDGET_SECONDS = 60
const ERROR_LENGTH = 200

/**
 * Picks the changed specs that fit the budget, the shortest first, so that one heavy spec does not push out the others.
 * The shortest one always runs; the run's own time limit bounds it.
 */
export function planBurnIn(changedSpecs, weights, budget = BUDGET_SECONDS) {
  const weightOf = (spec) => weights[spec] ?? DEFAULT_SPEC_WEIGHT
  const selected = []
  const leftOut = []
  let total = 0
  for (const spec of [...changedSpecs].sort((a, b) => weightOf(a) - weightOf(b) || (a < b ? -1 : 1))) {
    total += weightOf(spec)
    if (selected.length === 0 || total <= budget) selected.push(spec)
    else leftOut.push(spec)
  }
  return { selected, leftOut }
}

function firstErrorLine(message) {
  return stripVTControlCharacters(message).split('\n')[0].slice(0, ERROR_LENGTH)
}

const cell = (text) => text.replaceAll('|', '\\|').replaceAll('<', '&lt;')

function failureTable(failed) {
  return [
    '| Test | Failed | First error |',
    '|---|---|---|',
    ...failed.map((test) => `| ${cell(`${test.file} › ${test.title}`)} (${test.project}) | ${test.failures}/${test.runs} | ${cell(firstErrorLine(test.error))} |`),
  ].join('\n')
}

function headline(tests, failed) {
  if (tests.every((test) => test.runs === 0)) return '### UI burn-in did not run any test (advisory)'
  if (failed.length === 0) return `### UI burn-in: ${tests.length} tests passed every run (advisory)`
  return `### UI burn-in: ${failed.length} of ${tests.length} tests are flaky or broken (advisory)`
}

const runsOf = (tests) => tests.reduce((sum, test) => sum + test.runs, 0)
const plannedOf = (tests) => tests.reduce((sum, test) => sum + test.planned, 0)

/** Markdown for the job summary. Everything that did not run is named. */
export function toBurnInSummary({ errors, tests }, leftOut) {
  const failed = tests.filter((test) => test.failures > 0).sort((a, b) => b.failures - a.failures)
  const cutOff = [...Map.groupBy(tests, (test) => test.file)].filter(([, group]) => runsOf(group) < plannedOf(group))
  const list = (items) => items.map((item) => `- ${item}`).join('\n')
  return [
    headline(tests, failed),
    'Each test of the changed UI specs runs 10 times without retries on a page with a 3x slower CPU.',
    failed.length > 0 && failureTable(failed),
    errors.length > 0 && `**Errors outside of tests**\n\n${list(errors.map((error) => cell(firstErrorLine(error))))}`,
    cutOff.length > 0 &&
      `**Stopped by the time limit**\n\n${list(cutOff.map(([file, group]) => `\`${file}\`: ${runsOf(group)} of ${plannedOf(group)} test runs`))}`,
    leftOut.length > 0 &&
      `**Left out: more changed specs than one job can run**\n\n${list(leftOut.map((spec) => `\`${spec}\``))}\n\n` +
        `Run them with \`gh workflow run ui-burn-in.yaml --ref <branch> -f specs="${leftOut[0]}"\`.`,
    failed.length > 0 && 'How to react: `apps/core-web/e2e/README.md`, section "Flaky test guards".',
  ]
    .filter(Boolean)
    .join('\n\n')
}

function plan(env) {
  const known = discoverUiSmokeSpecs(webRoot).filter((spec) => !spec.startsWith('e2e/perf/'))
  const { selected, leftOut } = planBurnIn(parseChangedSpecs(env.BURN_IN_CHANGED_SPECS, known), loadShardWeights())
  const lines = [`specs=${selected.join(' ')}`, `left_out=${leftOut.join(' ')}`]
  console.log(lines.join('\n'))
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`)
}

const words = (value) => (value ?? '').split(/\s+/).filter(Boolean)

function readResults() {
  try {
    return JSON.parse(readFileSync(resultsFile, 'utf8'))
  } catch {
    return { errors: ['Playwright wrote no results, see the job log.'], tests: [] }
  }
}

function run(env) {
  const listDir = mkdtempSync(path.join(tmpdir(), 'pw-burn-in-'))
  const listFile = path.join(listDir, 'test-list.txt')
  writeFileSync(listFile, `${toTestListEntries(words(env.BURN_IN_SPECS)).join('\n')}\n`)
  rmSync(resultsFile, { force: true })
  const args = ['test', '--config=playwright.burn-in.config.ts', ...UI_SMOKE_PROJECTS, '--test-list', listFile]
  const { status } = spawnSync(process.execPath, [playwrightCli, ...args], { cwd: webRoot, env, stdio: 'inherit' })
  rmSync(listDir, { recursive: true, force: true })

  const summary = toBurnInSummary(readResults(), words(env.BURN_IN_LEFT_OUT))
  console.log(summary)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`)
  process.exitCode = status ?? 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'plan') plan(process.env)
  else run(process.env)
}
