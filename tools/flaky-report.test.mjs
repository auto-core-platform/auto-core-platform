import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import { ISSUE_MARKER, inlineCode, judgeRun, parseJobLog, planIssue, rankFlakyTests, toReport } from './flaky-report-lib.mjs'
import { createClient, evaluateNewRuns, listCandidates } from './flaky-report.mjs'

const list = (title, file = 'e2e/a.spec.ts') => `[chromium] › ${file}:12:3 › ${title}`
const key = (title, file = 'e2e/a.spec.ts') => JSON.stringify(['chromium', file, title])
const failure = (title, error) => ['', `  1) ${list(title)} ─────────`, '', `    ${error}`, '', '      80 |', '    > 81 |     expect(errors).toEqual([])', '         |                    ^', '']
/** One Playwright run as the CI log shows it: timestamps, colours, web server noise. */
function playwrightRun({ failed = [], flaky = [], passed = 5, notRun = 0 }) {
  const block = (names, word) => (names.length ? [`  \u001b[31m${names.length} ${word}\u001b[39m`, ...names.map((name) => `    ${list(name)} ───`)] : [])
  return [
    `Running ${failed.length + flaky.length + passed} tests using 4 workers`,
    `  ✓  1 ${list('works')} (1.2s)`,
    '[WebServer] 1:48:31 PM [vite] http proxy error: /api/x',
    ...[...failed, ...flaky].flatMap((name) => failure(name, `Error: ${name} broke`)),
    ...block(failed, 'failed'),
    ...block(flaky, 'flaky'),
    ...(notRun ? [`  ${notRun} did not run`] : []),
    `  ${passed} passed (9.0m)`,
  ]
}
const log = (...runs) => runs.flatMap(playwrightRun).map((line) => `2026-12-23T13:48:33.2261424Z ${line}`).join('\n')
const outcomes = (...logs) => Object.fromEntries(judgeRun({ 1: logs }).tests.map((test) => [JSON.parse(test.key)[2], test.outcome]))

describe('job logs', () => {
  it('reads failed and flaky tests with the first error and the source line', () => {
    const [attempt] = parseJobLog(log({ failed: ['bad'], flaky: ['shaky › @smoke'] }))
    assert.deepEqual(attempt.failed, [key('bad')])
    assert.deepEqual(attempt.flaky, [key('shaky › @smoke')])
    assert.equal(attempt.errors[key('bad')], 'Error: bad broke ⟵ expect(errors).toEqual([])')
  })

  it('counts a test as flaky when a retry, the rerun of the script or a re-run of the job passed', () => {
    assert.deepEqual(outcomes(log({ flaky: ['retry'], failed: ['rerun', 'broken'] }, { failed: ['broken'], passed: 1 })), {
      retry: 'flaky',
      rerun: 'flaky',
      broken: 'failed',
    })
    assert.deepEqual(outcomes(log({ failed: ['x'] }, { failed: ['x'] }), log({})), { x: 'flaky' })
  })

  it('does not take a rerun that broke off for a pass', () => {
    assert.deepEqual(outcomes(log({ failed: ['x'] }, { passed: 1, notRun: 3 })), { x: 'failed' })
    assert.deepEqual(outcomes(`${log({ failed: ['x'] })}\nRunning 1 test using 1 worker\n`), { x: 'failed' })
  })

  it('is no evaluated run without a finished Playwright run', () => {
    assert.equal(judgeRun({}), null)
    assert.equal(judgeRun({ 1: ['npm error'] }), null)
  })
})

const NOW = Date.parse('2026-12-23T12:00:00Z')
const run = (id, daysAgo, tests = []) => ({
  id: String(id),
  at: new Date(NOW - daysAgo * 86_400_000).toISOString(),
  tests: tests.map(([title, outcome, error = 'Error: x']) => ({ key: key(title), outcome, error, shard: '2' })),
})
const rank = (runs) => rankFlakyTests(runs, { now: NOW, days: 7 })
const render = (report, extra) => toReport(report, { now: NOW, days: 7, historyDays: 30, repoUrl: 'https://github.com/o/r', ...extra })

describe('ranking', () => {
  it('ranks by affected runs and leaves out tests that only failed for good', () => {
    const report = rank([
      run(1, 1, [['often', 'flaky'], ['broken', 'failed']]),
      run(2, 2, [['often', 'flaky'], ['once', 'flaky']]),
      run(3, 3, [['often', 'failed']]),
      { ...run(4, 1), tests: null },
      run(5, 9, [['often', 'flaky'], ['old', 'flaky']]),
    ])
    assert.deepEqual(report.ranking.map((entry) => [JSON.parse(entry.key)[2], entry.hits.length, entry.failedForGood, entry.before]), [['often', 2, 1, 1], ['once', 1, 0, 0]])
    assert.deepEqual([report.current, report.previous, report.runsWithFlake], [3, 1, 2])
    assert.equal(report.ranking[0].firstSeen, run(5, 9).at)
    const body = render(report)
    assert.match(body, /`often` \| 2\/3 \(67 %\) \(\+1 failed for good\) \| n\/a \| 2026-12-14 \/ 2026-12-22 \|/)
    assert.match(body, /\[12-22 #2\]\(https:\/\/github\.com\/o\/r\/actions\/runs\/1\)/)
  })

  it('shows the trend against the period before', () => {
    const before = Array.from({ length: 20 }, (_, i) => run(100 + i, 8, i < 2 ? [['up', 'flaky']] : []))
    const body = render(rank([run(1, 1, [['up', 'flaky'], ['fresh', 'flaky']]), run(2, 1), ...before]))
    assert.match(body, /`up` \| 1\/2 \(50 %\) \| ↑ from 10 %/)
    assert.match(body, /`fresh` \| 1\/2 \(50 %\) \| new/)
  })

  it('stays below the size limit of an issue', () => {
    const many = Array.from({ length: 200 }, (_, i) => [`${i} ${'ü@|`'.repeat(100)}`, 'flaky', '|'.repeat(500)])
    const body = render(rank([run(1, 1, many)]))
    assert.ok(body.length <= 60_000)
    assert.match(body, /\d+ more flaky tests are not listed, \d+ of them flaked in one run only\./)
  })
})

describe('untrusted text', () => {
  it('stays inside of one inline code span and one table cell', () => {
    assert.equal(inlineCode('a `b` | @team <img src=x>\n| c \\| d \u001b[31mred\u001b[39m \u202Eevil', 100), "`a 'b' \\| @\u200Bteam <img src=x> \\| c ⧵\\| d red evil`")
    assert.equal(inlineCode('x'.repeat(50), 10), `\`${'x'.repeat(9)}…\``)
    assert.equal(inlineCode(' \n', 10), '`(no text)`')
  })
})

describe('issue', () => {
  const bot = { login: 'github-actions[bot]' }
  const mine = { number: 7, state: 'open', user: bot, body: `${ISSUE_MARKER}\nold` }
  const flaky = { ranking: [{}] }
  const clean = { ranking: [] }

  it('updates its own issue in place and ignores copies of the marker', () => {
    const copy = { ...mine, number: 3, user: { login: 'someone' } }
    assert.deepEqual(planIssue([copy, { ...mine, number: 9 }, mine], flaky), { action: 'update', number: 7, state: 'open' })
    assert.deepEqual(planIssue([copy], flaky), { action: 'create' })
  })

  it('closes it when nothing is flaky and opens it again later', () => {
    assert.deepEqual(planIssue([mine], clean), { action: 'update', number: 7, state: 'closed' })
    assert.deepEqual(planIssue([{ ...mine, state: 'closed' }], clean), { action: 'none' })
    assert.deepEqual(planIssue([{ ...mine, state: 'closed' }], flaky), { action: 'update', number: 7, state: 'open' })
    assert.deepEqual(planIssue([], clean), { action: 'none' })
  })
})

describe('requests', () => {
  const candidates = [1, 2, 3].map((id) => ({ id, attempt: 1, at: run(id, id).at }))
  const failing = (status) => async () => {
    throw Object.assign(new Error(`HTTP ${status}`), { status })
  }

  it('does not download evaluated runs again, caps the rest and reports what is missing', async () => {
    const state = { runs: { 1: { attempt: 1, tests: [] } } }
    const { missing } = await evaluateNewRuns(failing(404), state, candidates, 1)
    // Run 2 has no logs any more, which is final; run 3 is over the limit.
    assert.deepEqual([Object.keys(state.runs), state.runs[2].tests, missing], [['1', '2'], null, 1])
  })

  it('tries again another day after a rate limit', async () => {
    const state = { runs: {} }
    assert.equal((await evaluateNewRuns(failing(429), state, candidates, 9)).missing, 3)
    assert.deepEqual(state.runs, {})
  })

  it('downloads an archive again that GitHub cut off', async () => {
    let requests = 0
    const cutOff = async () => {
      requests += 1
      return new Response('PK\u0003\u0004 cut off')
    }
    const { problems, missing } = await evaluateNewRuns(cutOff, { runs: {} }, candidates.slice(0, 1), 9)
    assert.deepEqual([requests, problems.length, missing], [3, 1, 1])
  })

  it('lists only merge queue runs of build.yaml and full UI runs, page by page', async () => {
    const urls = []
    const fetchImpl = async (url) => {
      urls.push(url)
      const full = url.includes('created=2026-12-23') && url.includes('status=success') && url.endsWith('&page=1')
      return Response.json({ workflow_runs: Array.from({ length: full ? 100 : 0 }, (_, id) => ({ id, run_attempt: 1, created_at: run(id, 0).at })) })
    }
    const found = await listCandidates(createClient({ repo: 'o/r', token: 't', fetchImpl }), { now: NOW, days: 1 })
    assert.equal(found.length, 100)
    assert.equal(urls.filter((url) => url.endsWith('&page=2')).length, 1)
    assert.ok(urls.every((url) => url.includes('/build.yaml/runs?event=merge_group&') || url.includes('/ui-e2e-full.yaml/runs?')))
  })
})

describe('.github/workflows/flaky-report.yaml', () => {
  const workflow = readFileSync(new URL('../.github/workflows/flaky-report.yaml', import.meta.url), 'utf8')

  it('never runs on pull requests or in the merge queue, and may write only issues', () => {
    assert.doesNotMatch(workflow, /^ {2}(pull_request|pull_request_target|merge_group|push|workflow_run):/m)
    assert.deepEqual(workflow.match(/^ +[\w-]+: write$/gm), ['      issues: write'])
    assert.doesNotMatch(workflow, /secrets\./)
  })
})
