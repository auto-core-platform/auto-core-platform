import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { listTaggedTests } from '../../../tools/golden-tags-lib.mjs'
import { decideBurnIn, findCandidates, readLimit, testKey, toDecisionSummary } from './burn-in-decision.mjs'
import { UI_SMOKE_PROJECTS } from './run-e2e-sharded.mjs'

/**
 * Second half of the UI burn-in, only for tests that reached the limit (job `compare` in ui-burn-in.yaml). The current directory
 * is apps/core-web of the base commit; this file comes from the pull request, so that an old base works too.
 *
 *   node <pull request>/apps/core-web/scripts/burn-in-compare.mjs run      runs the same tests ten times on the base commit
 *   node <pull request>/apps/core-web/scripts/burn-in-compare.mjs decide   writes the summary and burn-in-decision.json
 */
const BASE_FILE = 'burn-in-base.json'
const RESULTS_FILE = 'burn-in-results.json'
const DECISION_FILE = 'burn-in-decision.json'
const SEPARATOR = ' › '
/** The pull request waits for this job. A test that did not finish its ten runs gets the answer "no complete comparison". */
const TIME_LIMIT_MS = 4 * 60_000

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))

/**
 * Lines for --test-list. It splits a line on the separator, so a title that contains it cannot be named: then its whole file runs.
 */
export function toBaseTestList(listed, candidates) {
  const wanted = new Set(candidates.map(testKey))
  const lines = listed
    .filter((test) => wanted.has(testKey(test)))
    .map(({ project, file, titlePath }) => {
      const spec = file.replace(/^e2e\//, '')
      const isNameable = titlePath.every((title) => !title.includes('›') && title === title.trim())
      return isNameable ? [`[${project}]`, spec, ...titlePath].join(SEPARATOR) : spec
    })
  return [...new Set(lines)]
}

function playwright(args, options) {
  const cli = path.resolve('../../node_modules/@playwright/test/cli.js')
  // The web servers call vite by name, like under `npm run`.
  const PATH = [path.resolve('node_modules/.bin'), path.resolve('../../node_modules/.bin'), process.env.PATH].join(path.delimiter)
  return spawnSync(process.execPath, [cli, 'test', ...UI_SMOKE_PROJECTS, ...args], { ...options, env: { ...process.env, PATH } })
}

/** The tests of these specs on the base commit. A spec that the pull request adds has none. */
function listBaseTests(specs) {
  const existing = specs.filter((spec) => existsSync(spec))
  if (existing.length === 0) return []
  writeFileSync('burn-in-specs.txt', `${existing.map((spec) => spec.replace(/^e2e\//, '')).join('\n')}\n`)
  const { status, stdout, stderr } = playwright(['--list', '--reporter=json', '--test-list', 'burn-in-specs.txt'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (status !== 0) throw new Error(`playwright test --list failed with status ${status}: ${stderr}`)
  return listTaggedTests(JSON.parse(stdout)).map(({ project, file, titlePath }) => ({
    project,
    file: `e2e/${file}`,
    title: titlePath.join(SEPARATOR),
    titlePath,
  }))
}

function run(env) {
  const candidates = findCandidates(readJson(env.BURN_IN_HEAD_RESULTS).tests, readLimit(env))
  const listed = listBaseTests([...new Set(candidates.map((test) => test.file))])
  const lines = toBaseTestList(listed, candidates)
  console.log(`${candidates.length} tests reached the limit, on the base commit run:\n${lines.join('\n') || '(none, all are new)'}`)
  let tests = []
  if (lines.length > 0) {
    writeFileSync('burn-in-tests.txt', `${lines.join('\n')}\n`)
    rmSync(RESULTS_FILE, { force: true })
    playwright(['--config=playwright.burn-in.config.ts', `--global-timeout=${TIME_LIMIT_MS}`, '--test-list', 'burn-in-tests.txt'], { stdio: 'inherit' })
    tests = readJson(RESULTS_FILE).tests
  }
  writeFileSync(BASE_FILE, JSON.stringify({ listed, tests }))
}

/** Writes the answer for people (job summary) and for counting (burn-in-decision.json). */
function decide(env) {
  const base = existsSync(BASE_FILE) ? readJson(BASE_FILE) : null
  const decision = {
    ...decideBurnIn({ tests: readJson(env.BURN_IN_HEAD_RESULTS).tests, base, limit: readLimit(env) }),
    ...(base ? {} : { problem: 'the tests did not run on the base commit, see the job log' }),
  }
  const source = { pullRequest: env.BURN_IN_PR || null, headSha: env.BURN_IN_HEAD_SHA, baseSha: env.BURN_IN_BASE_SHA, runId: env.GITHUB_RUN_ID }
  writeFileSync(DECISION_FILE, JSON.stringify({ ...source, ...decision }, null, 2))
  const summary = toDecisionSummary(decision)
  console.log(summary)
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`)
  if (decision.wouldBlock) console.log('::warning::The UI burn-in would block this pull request (report only). See the job summary.')
  if (!base) console.log('::warning::The UI burn-in could not compare with the base commit.')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === 'decide') decide(process.env)
  else run(process.env)
}
