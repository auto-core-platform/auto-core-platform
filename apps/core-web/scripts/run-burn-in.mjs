import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stripVTControlCharacters } from 'node:util'
import { cell, findCandidates, readLimit } from './burn-in-decision.mjs'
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
const DEFAULT_SPEC_WEIGHT = 24
/** Normal test time (seconds, e2e-shard-weights.json) for one burn-in job. Measured in CI: 185 s take 14 minutes, so this is about 9. */
export const BUDGET_SECONDS = 110
const ERROR_LENGTH = 200
const MAX_UNMOCKED_ROWS = 60

const words = (value) => (value ?? '').split(/\s+/).filter(Boolean)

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

/** The requested names that are not UI smoke specs: misspelled, deleted, or visual and perf specs. */
export function unknownSpecs(value, knownSpecs) {
  return words(value).filter((name) => parseChangedSpecs(name, knownSpecs).length === 0)
}

function firstErrorLine(message) {
  return stripVTControlCharacters(message).split('\n')[0].slice(0, ERROR_LENGTH)
}

function failureTable(failed) {
  return [
    '| Test | Failed | First error |',
    '|---|---|---|',
    ...failed.map((test) => `| ${cell(`${test.file} › ${test.title}`)} (${test.project}) | ${test.failures}/${test.runs} | ${cell(firstErrorLine(test.error))} |`),
  ].join('\n')
}

/** One row per test. A test that passed is listed too: whether the 502 arrives before its last check is a race. */
function unmockedSection(tests) {
  const affected = tests.filter((test) => Object.keys(test.unmocked ?? {}).length > 0)
  if (affected.length === 0) return false
  const specs = new Set(affected.map((test) => test.file)).size
  const rows = affected.slice(0, MAX_UNMOCKED_ROWS).map((test) => {
    const requests = Object.entries(test.unmocked).map(([request, runs]) => `${cell(request)}${runs < test.runs ? ` (${runs}/${test.runs})` : ''}`)
    return `| ${cell(`${test.file} › ${test.title}`)} (${test.project}) | ${requests.join('<br>')} |`
  })
  return [
    `**API requests without a mock: ${affected.length} tests in ${specs} specs**`,
    'They got the 502 of the missing backend. A check like `expect(errors).toEqual([])` fails when it arrives in time, also if every run passed here.',
    ['| Test | Unmocked requests |', '|---|---|', ...rows].join('\n'),
    affected.length > rows.length && `${affected.length - rows.length} more tests: \`burn-in-results.json\` in the artifact \`ui-burn-in-report\`.`,
  ]
    .filter(Boolean)
    .join('\n\n')
}

function headline(tests, failed, errors) {
  const [runs, planned] = [runsOf(tests), plannedOf(tests)]
  if (runs === 0) return 'UI burn-in did not run any test'
  const incomplete = errors.length > 0 || runs < planned ? `incomplete: ${runs} of ${planned} runs` : null
  if (failed.length === 0) return `UI burn-in ${incomplete ?? `passed: ${tests.length} tests passed every run`}`
  return `UI burn-in: ${failed.length} of ${tests.length} tests are flaky or broken${incomplete ? `, ${incomplete}` : ''}`
}

const runsOf = (tests) => tests.reduce((sum, test) => sum + test.runs, 0)
const plannedOf = (tests) => tests.reduce((sum, test) => sum + test.planned, 0)

/** Markdown for the job summary. Every planned spec that did not run, or not completely, is named. */
export function toBurnInSummary({ errors, tests }, { selected, leftOut }) {
  const failed = tests.filter((test) => test.failures > 0).sort((a, b) => b.failures - a.failures)
  const notRun = selected.filter((spec) => tests.every((test) => test.file !== spec))
  const unfinished = [...Map.groupBy(tests, (test) => test.file)].filter(([, group]) => runsOf(group) < plannedOf(group))
  const list = (items) => items.map((item) => `- ${item}`).join('\n')
  return [
    `### ${headline(tests, failed, errors)} (advisory)`,
    'Each test of the changed UI specs runs 10 times without retries on a page with a 3x slower CPU.',
    failed.length > 0 && failureTable(failed),
    errors.length > 0 && `**Errors outside of tests**\n\n${list(errors.map((error) => cell(firstErrorLine(error))))}`,
    unfinished.length > 0 &&
      `**Did not finish**\n\n${list(unfinished.map(([file, group]) => `\`${file}\`: ${runsOf(group)} of ${plannedOf(group)} test runs`))}`,
    unmockedSection(tests),
    notRun.length > 0 &&
      `**No test ran: all skipped, or none belongs to the UI smoke projects**\n\n${list(notRun.map((spec) => `\`${spec}\``))}`,
    leftOut.length > 0 &&
      `**Left out: more changed specs than one job can run**\n\n${list(leftOut.map((spec) => `\`${spec}\``))}\n\n` +
        `Run them with \`gh workflow run ui-burn-in.yaml --ref <branch> -f specs="${leftOut[0]}"\`.`,
    (failed.length > 0 || unmockedSection(tests)) && 'How to react: `apps/core-web/e2e/README.md`, section "Flaky test guards".',
  ]
    .filter(Boolean)
    .join('\n\n')
}

/** A wrong limit has to stop here: the later steps may fail without failing the job. */
function hasValidLimit(env) {
  try {
    readLimit(env)
    return true
  } catch (error) {
    console.log(`::error::${error.message}`)
    return false
  }
}

function plan(env) {
  if (!hasValidLimit(env)) {
    process.exitCode = 1
    return
  }
  const known = discoverUiSmokeSpecs(webRoot).filter((spec) => !spec.startsWith('e2e/perf/'))
  const unknown = unknownSpecs(env.BURN_IN_CHANGED_SPECS, known)
  if (env.BURN_IN_REJECT_UNKNOWN === 'true' && (unknown.length > 0 || words(env.BURN_IN_CHANGED_SPECS).length === 0)) {
    console.log(`::error::Not a UI smoke spec under apps/core-web/e2e: ${unknown.join(', ') || '(no name given)'}`)
    process.exitCode = 1
    return
  }
  const { selected, leftOut } = planBurnIn(parseChangedSpecs(env.BURN_IN_CHANGED_SPECS, known), loadShardWeights())
  const lines = [`specs=${selected.join(' ')}`, `left_out=${leftOut.join(' ')}`]
  console.log(lines.join('\n'))
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`)
}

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

  const results = readResults()
  const summary = toBurnInSummary(results, { selected: words(env.BURN_IN_SPECS), leftOut: words(env.BURN_IN_LEFT_OUT) })
  console.log(summary)
  // Starts the job that runs the same tests on the base commit.
  const needsComparison = findCandidates(results.tests, readLimit(env)).length > 0
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `compare=${needsComparison}\n`)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`)
  process.exitCode = status ?? 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'plan') plan(process.env)
  else run(process.env)
}
