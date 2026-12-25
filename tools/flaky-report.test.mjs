import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { ISSUE_MARKER, findPublishBlocker, inlineCode, judgeRun, parseJobLog, parseState, planIssue, rankFlakyTests, toReport } from './flaky-report-lib.mjs'
import { createClient, evaluateNewRuns, listCandidates, restoreState } from './flaky-report.mjs'

const list = (title, file = 'e2e/a.spec.ts') => `[chromium] › ${file}:12:3 › ${title}`
const key = (title, file = 'e2e/a.spec.ts') => JSON.stringify(['chromium', file, title])
const failure = (title, error) => ['', `  1) ${list(title)} ─────────`, '', `    ${error}`, '', '      80 |', '    > 81 |     expect(errors).toEqual([])', '         |                    ^', '']
/** One Playwright run as the CI log shows it: timestamps, colours, web server noise. */
function playwrightRun({ failed = [], flaky = [], passes = ['works'], passed = 5, notRun = 0 }) {
  const block = (names, word) => (names.length ? [`  \u001b[31m${names.length} ${word}\u001b[39m`, ...names.map((name) => `    ${list(name)} ───`)] : [])
  return [
    `Running ${failed.length + flaky.length + passed} tests using 4 workers`,
    ...passes.map((name, index) => `  \u001b[32m✓\u001b[39m  ${index + 1} ${list(name)} (retry #1) (1.2s)`),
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
    assert.deepEqual(outcomes(log({ flaky: ['retry'], failed: ['rerun', 'broken'] }, { failed: ['broken'], passes: ['rerun'], passed: 1 })), {
      retry: 'flaky',
      rerun: 'flaky',
      broken: 'failed',
    })
    assert.deepEqual(outcomes(log({ failed: ['x'] }, { failed: ['x'] }), log({ passes: ['x'] })), { x: 'flaky' })
  })

  it('does not take a rerun that broke off, skipped the test or ended with an error for a pass', () => {
    const first = log({ failed: ['x'] })
    const rerun = (...lines) => ['', 'Running 1 test using 1 worker', ...lines].join('\n')
    assert.deepEqual(outcomes(first + rerun('  1 skipped')), { x: 'failed' })
    assert.deepEqual(outcomes(first + rerun('  1 error was not a part of any test, see above for details')), { x: 'failed' })
    assert.deepEqual(outcomes(first + rerun(`  ✓  1 ${list('x')} (950ms)`, '  1 passed (2.0s)')), { x: 'flaky' })
    assert.deepEqual(outcomes(log({ failed: ['x'] }, { passed: 1, notRun: 3 })), { x: 'failed' })
    assert.deepEqual(outcomes(`${log({ failed: ['x'] })}\nRunning 1 test using 1 worker\n`), { x: 'failed' })
  })

  it('reads unit tests, also when their shard number is the one of a UI job', () => {
    const line = (entry) => `2026-12-23T13:48:33.2261424Z vitest-flaky-report: ${JSON.stringify(entry)}`
    const test = (title, outcome) => line({ file: 'src/a.test.tsx', title, outcome, error: 'boom' })
    const done = line({ finished: true })
    const unit = (...logs) => judgeRun({ 1: [log({ flaky: ['ui'] })] }, { 1: logs.map((lines) => lines.join('\n')) })
    const titles = (result) => Object.fromEntries(result.tests.map(({ key: k, outcome }) => [JSON.parse(k)[2], outcome]))

    const first = [test('retry', 'flaky'), test('rerun', 'failed'), test('broken', 'failed'), done]
    const result = unit(first, [test('broken', 'failed'), done])
    assert.deepEqual(titles(result), { ui: 'flaky', retry: 'flaky', rerun: 'flaky', broken: 'failed' })
    assert.deepEqual(result.tests.find((entry) => entry.key.includes('retry')), { key: '["unit","src/a.test.tsx","retry"]', outcome: 'flaky', error: 'boom', shard: '1' })
    assert.equal(result.shards, 2)
    // A re-run that broke off proves no pass.
    assert.equal(titles(unit(first, ['npm error'])).rerun, 'failed')
    assert.equal(judgeRun({}, { 1: ['vitest-flaky-report: {broken'] }), null)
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
const rank = (runs, listed = runs) => rankFlakyTests(runs, { now: NOW, days: 7, listed })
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

  it('states the period and the runs it really covers', () => {
    const listed = Array.from({ length: 10 }, (_, i) => run(i, i))
    const body = render(rank([run(0, 0, [['x', 'flaky']]), run(1, 1), { ...run(2, 2), tests: null }], listed))
    assert.match(body, /1 flaky tests\*\* in 2 runs with frontend tests from 2026-12-22 12:00 to 2026-12-23 12:00 UTC\. 1 of these/)
    assert.match(body, /Checked 3 of the 8 finished .* The newest come first/)
    assert.doesNotMatch(render(rank([run(0, 0)])), /The newest come first/)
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
    assert.ok(inlineCode('half \uD83D', 100).isWellFormed())
    const cut = parseJobLog(['Running 1 test using 1 worker', ...failure('x', `${'e'.repeat(239)}😀`), '  1 failed', `    ${list('x')}`].join('\n'))
    assert.ok(Object.values(cut[0].errors)[0].isWellFormed())
  })
})

describe('issue', () => {
  const bot = { login: 'github-actions[bot]' }
  const mine = { number: 7, state: 'open', user: bot, body: `${ISSUE_MARKER}\nold` }
  const flaky = { ranking: [{}] }
  const clean = { ranking: [] }

  it('updates its own issue in place and ignores copies of the marker', () => {
    const copy = { ...mine, number: 3, user: { login: 'someone' } }
    assert.equal(planIssue([{ ...mine, body: `Note by a person\n${mine.body}` }], flaky).number, 7)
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

describe('partial results', () => {
  const complete = { tried: 400, failed: 0, stopped: false }
  const clean = (count, listed = count) => rank(Array.from({ length: count }, (_, i) => run(i, 1)), Array.from({ length: listed }, (_, i) => run(i, 1)))

  it('do not reach the issue', () => {
    assert.equal(findPublishBlocker(clean(100), complete), null)
    assert.match(findPublishBlocker(clean(100), { ...complete, stopped: true }), /refused/)
    assert.match(findPublishBlocker(clean(100), { ...complete, failed: 201 }), /201 of 400/)
    assert.match(findPublishBlocker(clean(19), complete), /only 19 runs/)
    // One archive that never arrives in full is no reason to stop for good.
    assert.equal(findPublishBlocker(clean(100), { tried: 1, failed: 1, stopped: false }), null)
  })

  it('close the issue only when nearly the whole period was checked', () => {
    assert.match(findPublishBlocker(clean(89, 100), complete), /only 89 of 100/)
    assert.equal(findPublishBlocker(clean(90, 100), complete), null)
    const flaky = rank(Array.from({ length: 30 }, (_, i) => run(i, 1, [['x', 'flaky']])), Array.from({ length: 100 }, (_, i) => run(i, 1)))
    assert.equal(findPublishBlocker(flaky, complete), null)
  })
})

/** A zip archive with one file, as GitHub sends it. */
function zipOf(name, text) {
  const directory = mkdtempSync(path.join(tmpdir(), 'flaky-report-test-'))
  try {
    writeFileSync(path.join(directory, name), text)
    execFileSync('python3', ['-I', '-m', 'zipfile', '-c', 'out.zip', name], { cwd: directory })
    return readFileSync(path.join(directory, 'out.zip'))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

describe('stored results', () => {
  const stored = { 5: { attempt: 1, at: run(5, 1).at, tests: run(5, 1, [['x', 'flaky']]).tests }, 6: { attempt: 2, at: run(6, 1).at, tests: null } }
  const text = JSON.stringify({ runs: stored })

  it('are accepted only in the expected shape', () => {
    assert.deepEqual(parseState(text), { runs: stored })
    const broken = [undefined, '', '[]', '{"runs":[]}', '{"runs":{"x":{}}}', text.replace('"flaky"', '"good"'), text.replace('"attempt":1', '"attempt":"1"'), text.replace('"shard":"2"', '"shard":"](x)"')]
    for (const value of broken) assert.equal(parseState(value), null, value)
  })

  /** GitHub with one artifact per run: run id -> archive, or a status for a refused download. */
  const github = (runs, archives) => async (route) => {
    if (route.startsWith('actions/workflows/')) {
      assert.match(route, /flaky-report\.yaml\/runs\?branch=main&status=completed/)
      return Response.json({ workflow_runs: runs })
    }
    const id = /\d+/.exec(route)[0]
    if (!route.endsWith('/zip')) return Response.json({ artifacts: archives[id] === undefined ? [] : [{ id: Number(id), expired: false }] })
    if (typeof archives[id] === 'number') throw Object.assign(new Error('refused'), { status: archives[id] })
    return new Response(archives[id])
  }
  const own = (id, extra) => ({ id, head_branch: 'main', event: 'schedule', ...extra })
  const good = zipOf('state.json', text)

  it('come from the newest run on main', async () => {
    assert.deepEqual(await restoreState(github([own(2), own(1)], { 2: good, 1: 'x' })), { state: { runs: stored }, note: null })
    const foreign = [own(3, { event: 'pull_request' }), own(2, { head_branch: 'other' })]
    assert.deepEqual((await restoreState(github(foreign, { 3: good, 2: good }))).state, { runs: {} })
  })

  it('fall back to an older run, then to nothing, and say so', async () => {
    const damaged = await restoreState(github([own(4), own(3), own(2), own(1)], { 4: 'no zip', 3: zipOf('state.json', '{}'), 1: good }))
    assert.deepEqual(damaged.state, { runs: stored })
    assert.match(damaged.note, /those of run 1 were used/)
    assert.match((await restoreState(github([], {}))).note, /started from nothing/)
  })

  it('are not replaced by nothing when GitHub refuses the download', async () => {
    await assert.rejects(restoreState(github([own(1)], { 1: 403 })), /refused/)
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

  it('keeps the issue when a rate limit stops the downloads after one clean run', async () => {
    const archive = zipOf('4_Frontend UI Smoke (shard 1_6).txt', log({}))
    const many = Array.from({ length: 400 }, (_, i) => ({ id: i + 1, attempt: 1, at: run(i, i / 1000).at }))
    const state = { runs: {} }
    let requests = 0
    const limited = async () => (requests++ === 0 ? new Response(archive) : failing(403)())
    const downloads = await evaluateNewRuns(limited, state, many, 400)
    const report = rank(Object.entries(state.runs).map(([id, entry]) => ({ id, ...entry })), many)
    assert.deepEqual([report.current, downloads.stopped, downloads.missing], [1, true, 399])
    assert.match(findPublishBlocker(report, { ...downloads, failed: downloads.problems.length }), /refused/)
  })

  it('reads the logs of the unit test jobs, also under their former name', async () => {
    const lines = [{ file: 'src/a.test.ts', title: 'x', outcome: 'flaky', error: '' }, { finished: true }].map((entry) => `vitest-flaky-report: ${JSON.stringify(entry)}`)
    for (const job of ['Frontend Unit Tests (shard 2_4)', 'Frontend Lint, Build and Unit Tests (shard 2_2)']) {
      const archive = zipOf(`12_${job}.txt`, lines.join('\n'))
      const state = { runs: {} }
      await evaluateNewRuns(async () => new Response(archive), state, candidates.slice(0, 1), 9)
      assert.deepEqual(state.runs[1].tests, [{ key: '["unit","src/a.test.ts","x"]', outcome: 'flaky', error: '', shard: '2' }], job)
    }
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

  it('keeps the results as an artifact also when the report fails', () => {
    assert.match(workflow, /if: always\(\)\n +uses: actions\/upload-artifact@\S+ # \S+\n +with:\n +name: flaky-report-state\n/)
    assert.doesNotMatch(workflow, /actions\/cache/)
  })
})
