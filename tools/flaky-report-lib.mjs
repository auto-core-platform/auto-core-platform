/**
 * Flaky frontend test report: reads Playwright's list output and the lines of apps/core-web/scripts/vitest-flaky-reporter.ts
 * from the CI job logs, decides per run which tests were flaky, and renders the ranking. No I/O here, see flaky-report.mjs.
 *
 * Flaky means: failed and then passed on the same commit, on the retry of Playwright or Vitest, on the rerun in run-ui-smoke.sh, or in a
 * re-run of the job. A test that failed every time belongs to the change under test and is not ranked.
 */
import { stripVTControlCharacters } from 'node:util'

export const ISSUE_MARKER = '<!-- flaky-ui-test-report -->'
export const ISSUE_LABEL = 'flaky-tests'
export const ISSUE_TITLE = 'Flaky UI and unit tests (updated daily)'
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_ROWS = 40
const MAX_BODY = 60_000
const TITLE_LENGTH = 200
const ERROR_LENGTH = 240
/** With fewer runs in the period before, a share says too little for a trend. */
const MIN_RUNS_FOR_TREND = 20
/** The issue is updated only from at least this many runs, and closed only when this share of the period was checked. */
const MIN_RUNS_TO_PUBLISH = 20
const MIN_SHARE_TO_CLOSE = 0.9
/** So many failed downloads are normal: archives that GitHub never delivers in full are tried every day. */
const TOLERATED_FAILURES = 5

const TIMESTAMP = /^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /
const RUN_START = /^Running \d+ tests? using \d+ workers?/
const COUNT = /^ {2}(\d+) (passed|failed|flaky|skipped|interrupted|did not run|errors?)\b/
const PASSED_TEST = /^ +✓ +\d+ \[([\w-]+)\] › (\S+?):\d+:\d+ › (.+?)(?: \(retry #\d+\))? \([\d.]+m?s\)$/
const LISTED_TEST = /^ {4}\[([\w-]+)\] › (\S+?):\d+:\d+ › (.+)$/
const FAILURE_HEADER = /^ {2}\d+\) \[([\w-]+)\] › (\S+?):\d+:\d+ › (.+)$/

/** Written by apps/core-web/scripts/vitest-flaky-reporter.ts. */
const UNIT_LINE = /^vitest-flaky-report: (\{.*\})$/
/** Takes the place of the Playwright project in the key of a unit test. */
const UNIT_PROJECT = 'unit'

/** Without the line number: it moves with every change of the spec. */
const testKey = ([, project, file, title]) => JSON.stringify([project, file, title.replace(/ ─+$/, '').trim().toWellFormed()])

const newAttempt = () => ({ passed: new Set(), failed: [], flaky: [], errors: {}, finished: false })

/** Reads one line inside of a failure block: the first message, then the source line that Playwright marks with `>`. */
function readErrorLine(errors, key, line) {
  const text = line.trim()
  if (!text) return
  if (!errors[key]) {
    // A cut can split an emoji; GitHub rejects half of one.
    errors[key] = text.slice(0, ERROR_LENGTH).toWellFormed()
    return
  }
  const source = /^> *\d+ \| *(.+)$/.exec(text)?.[1]
  if (source && !errors[key].includes(' ⟵ ')) errors[key] = `${errors[key].slice(0, ERROR_LENGTH / 2)} ⟵ ${source}`.slice(0, ERROR_LENGTH).toWellFormed()
}

/** The count lines end a failure block and may start the list of the tests they count. Returns that list, if any. */
function readCount(attempt, word) {
  attempt.finished = true
  return word === 'failed' || word === 'flaky' ? attempt[word] : null
}

/** Reads one line of a Playwright run. `open` is the block the line is in: a failure (`key`), a list of tests (`list`) or none. */
function readRunLine(attempt, open, line) {
  const header = FAILURE_HEADER.exec(line)
  if (header) return { key: testKey(header) }
  const count = COUNT.exec(line)
  if (count) return { list: readCount(attempt, count[2]) }
  const passed = PASSED_TEST.exec(line)
  if (passed) attempt.passed.add(testKey(passed))
  if (open.key) readErrorLine(attempt.errors, open.key, line)
  if (!open.list) return open
  const listed = LISTED_TEST.exec(line)
  if (!listed) return {}
  open.list.push(testKey(listed))
  return open
}

/** The Playwright runs in one job log, in order: the first attempt and, after a failure, the rerun by run-ui-smoke.sh. */
export function parseJobLog(log) {
  const attempts = []
  let open = {}
  for (const raw of log.split(/\r?\n/)) {
    const line = stripVTControlCharacters(raw.replace(TIMESTAMP, ''))
    if (RUN_START.test(line)) {
      attempts.push(newAttempt())
      open = {}
    } else if (attempts.length > 0) {
      open = readRunLine(attempts.at(-1), open, line)
    }
  }
  return attempts.filter((attempt) => attempt.finished)
}

/**
 * Outcome per test for one shard, from all its Playwright runs on this commit: 'flaky' or 'failed' (never passed).
 * Only the ✓ line of a test counts as a pass: a rerun can also skip it, or end before it with an error.
 */
export function judgeShard(attempts) {
  const outcomes = {}
  const passedAfter = (index, key) => attempts.slice(index + 1).some((rerun) => rerun.passed.has(key))
  attempts.forEach((attempt, index) => {
    const errorOf = (key) => outcomes[key]?.error || (attempt.errors[key] ?? '')
    for (const key of attempt.flaky) outcomes[key] = { outcome: 'flaky', error: errorOf(key) }
    for (const key of attempt.failed) {
      const flaky = outcomes[key]?.outcome === 'flaky' || passedAfter(index, key)
      outcomes[key] = { outcome: flaky ? 'flaky' : 'failed', error: errorOf(key) }
    }
  })
  return outcomes
}

function parseUnitLine(line) {
  const json = UNIT_LINE.exec(line)?.[1]
  if (!json) return null
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}

/** The finished Vitest runs in one job log, in the form of parseJobLog. */
export function parseUnitJobLog(log) {
  const attempts = []
  let attempt = newAttempt()
  for (const raw of log.split(/\r?\n/)) {
    const entry = parseUnitLine(stripVTControlCharacters(raw.replace(TIMESTAMP, '')))
    if (entry?.finished) {
      const failed = new Set(attempt.failed)
      // Vitest does not list the passed tests. A shard always runs the same files, so every other test of it passed.
      attempts.push({ ...attempt, passed: { has: (key) => !failed.has(key) }, finished: true })
      attempt = newAttempt()
    } else if (entry && ['flaky', 'failed'].includes(entry.outcome)) {
      const key = JSON.stringify([UNIT_PROJECT, String(entry.file), String(entry.title)])
      attempt[entry.outcome].push(key)
      attempt.errors[key] = String(entry.error)
    }
  }
  return attempts
}

/**
 * `shards` and `unitShards`: shard number -> logs of that UI or unit test job, oldest first. Null when no shard finished a run.
 */
export function judgeRun(shards, unitShards = {}) {
  const tests = []
  let finishedShards = 0
  for (const [jobs, parse] of [[shards, parseJobLog], [unitShards, parseUnitJobLog]]) {
    for (const [shard, logs] of Object.entries(jobs)) {
      const attempts = logs.flatMap(parse)
      if (attempts.length > 0) finishedShards += 1
      for (const [key, { outcome, error }] of Object.entries(judgeShard(attempts))) tests.push({ key, outcome, error, shard })
    }
  }
  // V8 keeps the whole log in memory for every substring of it. The copy lets go of about 12 MB per run.
  return finishedShards > 0 ? JSON.parse(JSON.stringify({ shards: finishedShards, tests })) : null
}

const share = (count, total) => (total === 0 ? 0 : count / total)
const percent = (value) => `${value > 0 && value < 0.01 ? '<1' : Math.round(value * 100)} %`
const day = (iso) => iso.slice(0, 10)
const minute = (iso) => iso.slice(0, 16).replace('T', ' ')

/** `to` is not part of the period. */
function runsBetween(runs, from, to) {
  return runs.filter((run) => Date.parse(run.at) >= from && Date.parse(run.at) < to)
}

/**
 * `runs`: `{ id, at, kind, shards, tests }`. Runs without test data (`tests: null`) are not counted as evaluated.
 * `listed`: all finished runs GitHub knows, `{ id, at }`, to tell how much of the period was checked.
 * Compares the last `days` days with the same number of days before.
 */
export function rankFlakyTests(runs, { now, days, listed }) {
  const evaluated = runs.filter((run) => run.tests).sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
  const from = now - days * DAY_MS
  const current = runsBetween(evaluated, from, Infinity)
  const previous = runsBetween(evaluated, from - days * DAY_MS, from)
  const checked = new Set(runs.map((run) => String(run.id)))
  const listedNow = runsBetween(listed, from, Infinity)
  const tests = new Map()
  for (const run of evaluated) {
    for (const { key, outcome, error, shard } of run.tests) {
      const entry = tests.get(key) ?? { key, flaky: [], failed: [] }
      tests.set(key, entry)
      entry[outcome].push({ run, error, shard })
    }
  }
  const inPeriod = (hits, period) => hits.filter(({ run }) => period.includes(run))
  const ranking = [...tests.values()]
    .map((entry) => ({
      key: entry.key,
      hits: inPeriod(entry.flaky, current),
      before: inPeriod(entry.flaky, previous).length,
      failedForGood: inPeriod(entry.failed, current).length,
      firstSeen: entry.flaky.at(-1)?.run.at,
      lastSeen: entry.flaky[0]?.run.at,
    }))
    .filter((entry) => entry.hits.length > 0)
    .sort((a, b) => b.hits.length - a.hits.length || Date.parse(b.lastSeen) - Date.parse(a.lastSeen) || (a.key < b.key ? -1 : 1))
  return {
    ranking,
    current: current.length,
    from: current.at(-1)?.at,
    to: current[0]?.at,
    listed: listedNow.length,
    checked: listedNow.filter((run) => checked.has(String(run.id))).length,
    previous: previous.length,
    runsWithFlake: current.filter((run) => run.tests.some((test) => test.outcome === 'flaky')).length,
  }
}

/**
 * Test titles and error texts come from pull requests. Inline code keeps Markdown, HTML, issue references and mentions inert;
 * backticks would end it, a pipe would end the table cell, and a zero-width space after `@` covers any other consumer.
 */
export function inlineCode(text, maxLength) {
  const clean = stripVTControlCharacters(text)
    .toWellFormed()
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ')
    .trim()
  const characters = [...clean]
  const short = characters.length > maxLength ? `${characters.slice(0, maxLength - 1).join('')}…` : clean
  // A backslash directly before the pipe would escape our escape.
  return `\`${short.replaceAll('`', "'").replaceAll('\\', '⧵').replaceAll('|', '\\|').replaceAll('@', '@\u200B') || '(no text)'}\``
}

function trend(entry, { current, previous }) {
  if (previous < MIN_RUNS_FOR_TREND) return 'n/a'
  if (entry.before === 0) return 'new'
  const [now, before] = [share(entry.hits.length, current), share(entry.before, previous)]
  const arrow = now > before * 1.25 ? '↑' : now < before * 0.8 ? '↓' : '→'
  return `${arrow} from ${percent(before)}`
}

function row(entry, report, repoUrl) {
  const [project, file, title] = JSON.parse(entry.key)
  const examples = entry.hits
    .slice(0, 3)
    .map(({ run, shard }) => `[${day(run.at).slice(5)} #${Number(shard)}](${repoUrl}/actions/runs/${Number(run.id)})`)
  const failed = entry.failedForGood > 0 ? ` (+${entry.failedForGood} failed for good)` : ''
  const error = entry.hits.find((hit) => hit.error)?.error ?? ''
  const cells = [
    `${inlineCode(file.replace(/^e2e\//, ''), 100)} ${inlineCode(title, TITLE_LENGTH)}${project === 'chromium' ? '' : ` ${inlineCode(project, 30)}`}`,
    `${entry.hits.length}/${report.current} (${percent(share(entry.hits.length, report.current))})${failed}`,
    trend(entry, report),
    `${day(entry.firstSeen)} / ${day(entry.lastSeen)}`,
    inlineCode(error, ERROR_LENGTH),
    examples.join(', '),
  ]
  return `| ${cells.join(' | ')} |`
}

/**
 * Why this result must not reach the issue, or null. A partial result would drop most tests from it, or close it.
 * `downloads`: `{ tried, failed, stopped }` of this execution.
 */
export function findPublishBlocker(report, { tried, failed, stopped }) {
  if (stopped) return 'GitHub refused further requests, so the downloads stopped early'
  if (failed > TOLERATED_FAILURES && failed * 2 > tried) return `${failed} of ${tried} log downloads failed`
  if (report.current < MIN_RUNS_TO_PUBLISH) return `only ${report.current} runs with frontend tests were evaluated`
  if (report.ranking.length === 0 && report.checked < report.listed * MIN_SHARE_TO_CLOSE) {
    return `nothing is flaky so far, but only ${report.checked} of ${report.listed} runs were checked`
  }
  return null
}

/** The issue body and job summary. Drops rows from the end when it gets too long for an issue. */
export function toReport(report, { now, days, historyDays, repoUrl }) {
  const { ranking, current, runsWithFlake, listed, checked } = report
  const period = current > 0 ? ` from ${minute(report.from)} to ${minute(report.to)} UTC` : ''
  const head = [
    ISSUE_MARKER,
    '_Written by `.github/workflows/flaky-report.yaml`. Every run replaces this text, so put notes in a comment._',
    `**${ranking.length} flaky tests** in ${current} runs with frontend tests${period}. ${runsWithFlake} of these runs had at least one.`,
    `Checked ${checked} of the ${listed} finished merge queue and full UI runs of the last ${days} days, as of ${minute(new Date(now).toISOString())} UTC.` +
      (checked < listed ? ' The newest come first; the others follow on the next days, because the number of downloads per day is limited.' : ''),
    'Flaky: failed, then passed on a retry on the same commit. Tests that failed every time are only shown as "failed for good". ' +
      `Trend: share of runs compared with the ${days} days before (${report.previous} evaluated runs). First seen: within the last ${historyDays} days. Example links: date and shard.`,
  ]
  if (ranking.length === 0) return `${[...head, 'Nothing is flaky at the moment.'].join('\n\n')}\n`

  const foot = 'How to fix: `apps/core-web/e2e/README.md`, section "Flaky test guards".'
  const rows = ranking.slice(0, MAX_ROWS).map((entry) => row(entry, report, repoUrl))
  const render = () => {
    const hidden = ranking.slice(rows.length)
    const once = hidden.filter((entry) => entry.hits.length === 1).length
    const rest = hidden.length > 0 && `${hidden.length} more flaky tests are not listed, ${once} of them flaked in one run only.`
    const table = ['| Test | Runs affected | Trend | First / last seen | First error | Examples |', '|---|---|---|---|---|---|', ...rows].join('\n')
    return `${[...head, table, rest, foot].filter(Boolean).join('\n\n')}\n`
  }
  while (render().length > MAX_BODY) rows.pop()
  return render()
}

/** What to do with the one rolling issue. Only an issue this workflow wrote itself counts, whoever else copies the marker. */
export function planIssue(issues, report) {
  const existing = issues
    .filter((issue) => !issue.pull_request && issue.user?.login === 'github-actions[bot]' && issue.body?.includes(ISSUE_MARKER))
    .sort((a, b) => a.number - b.number)[0]
  const state = report.ranking.length > 0 ? 'open' : 'closed'
  if (existing) return existing.state === 'closed' && state === 'closed' ? { action: 'none' } : { action: 'update', number: existing.number, state }
  return { action: state === 'open' ? 'create' : 'none' }
}

const isTestResult = (test) => {
  if (!['flaky', 'failed'].includes(test?.outcome) || typeof test.error !== 'string' || !/^\d+$/.test(test.shard)) return false
  const key = JSON.parse(test.key)
  return Array.isArray(key) && key.length === 3 && key.every((part) => typeof part === 'string')
}
const isRunResult = ([id, run]) =>
  /^\d+$/.test(id) &&
  Number.isInteger(run?.attempt) &&
  typeof run.at === 'string' &&
  !Number.isNaN(Date.parse(run.at)) &&
  (run.tests === null || (Array.isArray(run.tests) && run.tests.every(isTestResult)))

/** The stored results of earlier executions, or null when the text is anything else. */
export function parseState(text) {
  try {
    const { runs } = JSON.parse(text)
    return runs && !Array.isArray(runs) && Object.entries(runs).every(isRunResult) ? { runs } : null
  } catch {
    return null
  }
}
