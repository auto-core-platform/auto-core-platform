#!/usr/bin/env node
/**
 * Ranks the flaky UI tests of the merge queue runs and full UI runs, see flaky-report-lib.mjs.
 *
 *   GITHUB_TOKEN=... node tools/flaky-report.mjs --state <file> [--max-runs 400] [--days 7] [--publish]
 *
 * Without --publish it only reads, and prints the report. With it, it writes the job summary and the one rolling issue.
 *
 * One request downloads the logs of a whole run (about 4 MB), so a day costs about 250 requests; the workflow token has 1000 per
 * hour for the whole repository. The state file keeps the result of each run, so every run is downloaded only once.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ISSUE_LABEL, ISSUE_TITLE, judgeRun, planIssue, rankFlakyTests, toReport } from './flaky-report-lib.mjs'

const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_DAYS = 30
const PARALLEL_DOWNLOADS = 6
// Only the whole log of a job, at the top level of the archive: "4_Frontend UI Smoke (shard 3_6).txt".
const SHARD_LOG = /^\d+_(?:Frontend UI Smoke|UI Full Regression) \(shard (\d+)_\d+\)\.txt$/

export function createClient({ repo, token, apiUrl = 'https://api.github.com', fetchImpl = fetch }) {
  return async (route, { method = 'GET', body } = {}) => {
    const response = await fetchImpl(`${apiUrl}/repos/${repo}/${route}`, {
      method,
      body: body && JSON.stringify(body),
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
      signal: AbortSignal.timeout(120_000),
    })
    if (!response.ok) throw Object.assign(new Error(`${method} ${route.split('?')[0]}: HTTP ${response.status}`), { status: response.status })
    return response
  }
}

async function listRuns(request, workflow, query) {
  const runs = []
  for (let page = 1; ; page += 1) {
    const response = await request(`actions/workflows/${workflow}/runs?${query}&per_page=100&page=${page}`)
    const { workflow_runs: batch } = await response.json()
    runs.push(...batch)
    if (batch.length < 100) return runs
  }
}

/** Runs of the last `days` days that ended with a result, newest first. The API returns 1000 runs per query, hence one per day. */
export async function listCandidates(request, { now, days }) {
  const found = []
  for (const status of ['success', 'failure']) {
    for (let age = 0; age <= days; age += 1) {
      const date = new Date(now - age * DAY_MS).toISOString().slice(0, 10)
      found.push(...(await listRuns(request, 'build.yaml', `event=merge_group&status=${status}&created=${date}`)))
    }
    const since = new Date(now - days * DAY_MS).toISOString().slice(0, 10)
    // Pull requests without the full-run label end as "skipped" and are not listed.
    found.push(...(await listRuns(request, 'ui-e2e-full.yaml', `status=${status}&created=%3E%3D${since}`)))
  }
  return found
    .map((run) => ({ id: run.id, attempt: run.run_attempt, at: run.created_at }))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

/** Shard number -> its log, from the zip archive GitHub returns for a run. */
export function readShardLogs(archive) {
  const directory = mkdtempSync(path.join(tmpdir(), 'flaky-report-'))
  const file = path.join(directory, 'logs.zip')
  const unzip = (...args) => execFileSync('unzip', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: 'pipe' })
  try {
    writeFileSync(file, archive)
    const names = unzip('-Z1', file).split('\n').filter((name) => SHARD_LOG.test(name))
    return names.map((name) => ({ shard: SHARD_LOG.exec(name)[1], log: unzip('-p', file, name) }))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** GitHub builds the archive while sending it and sometimes ends it too early, with status 200. unzip then rejects it. */
async function downloadShardLogs(request, route, triesLeft = 2) {
  const response = await request(route)
  try {
    return readShardLogs(Buffer.from(await response.arrayBuffer()))
  } catch (error) {
    if (triesLeft === 0) throw error
    return downloadShardLogs(request, route, triesLeft - 1)
  }
}

/** All attempts of a run: "Re-run failed jobs" keeps the commit, so a test that passes there was flaky too. */
export async function evaluateRun(request, { id, attempt }) {
  const shards = {}
  for (let number = 1; number <= attempt; number += 1) {
    for (const { shard, log } of await downloadShardLogs(request, `actions/runs/${id}/attempts/${number}/logs`)) (shards[shard] ??= []).push(log)
  }
  return judgeRun(shards)
}

function readState(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { runs: {} }
  }
}

/** Adds the results of the newest runs that are not in the state yet. Stops early when GitHub limits the requests. */
export async function evaluateNewRuns(request, state, candidates, maxRuns) {
  const open = candidates.filter((run) => state.runs[run.id]?.attempt !== run.attempt)
  const queue = open.slice(0, maxRuns)
  const problems = []
  async function worker() {
    for (let run = queue.shift(); run; run = queue.shift()) {
      try {
        const result = await evaluateRun(request, run)
        state.runs[run.id] = { attempt: run.attempt, at: run.at, shards: result?.shards ?? 0, tests: result?.tests ?? null }
      } catch (error) {
        problems.push(`run ${run.id}: ${error.message.split('\n')[0]}`)
        // Logs that are gone stay gone; everything else is tried again on the next day.
        if ([404, 410].includes(error.status)) state.runs[run.id] = { attempt: run.attempt, at: run.at, shards: 0, tests: null }
        if ([403, 429].includes(error.status)) queue.length = 0
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, worker))
  return { problems, missing: open.filter((run) => state.runs[run.id]?.attempt !== run.attempt).length }
}

async function publishIssue(request, report, body) {
  const issues = await (await request(`issues?labels=${ISSUE_LABEL}&state=all&per_page=100`)).json()
  const plan = planIssue(issues, report)
  if (plan.action === 'update') {
    await request(`issues/${plan.number}`, { method: 'PATCH', body: { title: ISSUE_TITLE, body, state: plan.state } })
  } else if (plan.action === 'create') {
    const label = { name: ISSUE_LABEL, color: 'fbca04', description: 'Report of flaky UI tests, written by flaky-report.yaml' }
    // 422: the label exists already.
    await request('labels', { method: 'POST', body: label }).catch((error) => {
      if (error.status !== 422) throw error
    })
    await request('issues', { method: 'POST', body: { title: ISSUE_TITLE, body, labels: [ISSUE_LABEL] } })
  }
  console.log(`Issue: ${plan.action}${plan.number ? ` #${plan.number} (${plan.state})` : ''}`)
}

async function main() {
  const { values } = parseArgs({
    options: {
      state: { type: 'string' },
      days: { type: 'string', default: '7' },
      'max-runs': { type: 'string', default: '400' },
      publish: { type: 'boolean', default: false },
    },
  })
  const repo = process.env.GITHUB_REPOSITORY || 'auto-core-platform/auto-core-platform'
  const request = createClient({ repo, token: process.env.GITHUB_TOKEN, apiUrl: process.env.GITHUB_API_URL })
  const now = Date.now()
  const days = Number(values.days)

  const state = values.state ? readState(values.state) : { runs: {} }
  const candidates = await listCandidates(request, { now, days: days * 2 })
  const { problems, missing } = await evaluateNewRuns(request, state, candidates, Number(values['max-runs']))
  for (const [id, run] of Object.entries(state.runs)) if (Date.parse(run.at) < now - HISTORY_DAYS * DAY_MS) delete state.runs[id]
  if (values.state) writeFileSync(values.state, JSON.stringify(state))
  console.error(`${candidates.length} runs found, ${missing} not evaluated yet, ${problems.length} problems`)
  for (const problem of problems.slice(0, 20)) console.error(problem)

  const report = rankFlakyTests(Object.entries(state.runs).map(([id, run]) => ({ id, ...run })), { now, days })
  // An empty result would close the issue although nothing was checked.
  if (report.current === 0) throw new Error('No run could be evaluated, the issue stays as it is.')
  const body = toReport(report, { now, days, historyDays: HISTORY_DAYS, missing, repoUrl: `https://github.com/${repo}` })
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body)
  else console.log(body)
  if (values.publish) await publishIssue(request, report, body)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
