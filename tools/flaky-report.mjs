#!/usr/bin/env node
/**
 * Ranks the flaky UI and frontend unit tests of the merge queue runs and full UI runs, see flaky-report-lib.mjs.
 *
 *   GITHUB_TOKEN=... node tools/flaky-report.mjs --state <file> [--restore] [--max-runs 400] [--days 7] [--publish]
 *
 * Without --publish it only reads GitHub. With it, it also writes the one rolling issue, unless the result is only partial.
 *
 * One request downloads the logs of a whole run (about 4 MB), so a day costs about 250 requests; the workflow token has 1000 per
 * hour for the whole repository. The state file keeps the result of each run, so that it is not downloaded again. The workflow
 * uploads it as an artifact, and --restore reads it from there. The Actions cache is no place for it: this repository fills it
 * within an hour.
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { ISSUE_LABEL, ISSUE_TITLE, findPublishBlocker, judgeRun, parseState, planIssue, rankFlakyTests, toReport } from './flaky-report-lib.mjs'

const DAY_MS = 24 * 60 * 60 * 1000
const HISTORY_DAYS = 30
const PARALLEL_DOWNLOADS = 6
const WORKFLOW = 'flaky-report.yaml'
const STATE_BRANCH = 'main'
const STATE_ARTIFACT = 'flaky-report-state'
const STATE_FILE = /^state\.json$/
// Only the whole log of a job, at the top level of the archive: "4_Frontend UI Smoke (shard 3_6).txt". The unit test job had another name before.
const SHARD_LOG = /^\d+_(?:Frontend UI Smoke|UI Full Regression|(Frontend Unit Tests|Frontend Lint, Build and Unit Tests)) \(shard (\d+)_\d+\)\.txt$/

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

/** The files at the top level of a zip archive whose name matches. */
function readArchive(archive, pattern) {
  const directory = mkdtempSync(path.join(tmpdir(), 'flaky-report-'))
  const file = path.join(directory, 'archive.zip')
  const unzip = (...args) => execFileSync('unzip', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: 'pipe' })
  try {
    writeFileSync(file, archive)
    const names = unzip('-Z1', file).split('\n').filter((name) => pattern.test(name))
    return names.map((name) => ({ name, text: unzip('-p', file, name) }))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

/** GitHub builds log archives while sending them and sometimes ends one too early, with status 200. unzip then rejects it. */
async function downloadArchive(request, route, pattern, triesLeft = 2) {
  const response = await request(route)
  try {
    return readArchive(Buffer.from(await response.arrayBuffer()), pattern)
  } catch (error) {
    // A new error, because `status` of this one is the exit code of unzip and not an HTTP status.
    if (triesLeft === 0) throw new Error(`no complete archive: ${error.message.split('\n')[0]}`)
    return downloadArchive(request, route, pattern, triesLeft - 1)
  }
}

/** All attempts of a run: "Re-run failed jobs" keeps the commit, so a test that passes there was flaky too. */
export async function evaluateRun(request, { id, attempt }) {
  const shards = {}
  const unitShards = {}
  for (let number = 1; number <= attempt; number += 1) {
    for (const { name, text } of await downloadArchive(request, `actions/runs/${id}/attempts/${number}/logs`, SHARD_LOG)) {
      const [, unit, shard] = SHARD_LOG.exec(name)
      const jobs = unit ? unitShards : shards
      ;(jobs[shard] ??= []).push(text)
    }
  }
  return judgeRun(shards, unitShards)
}

async function readStateArtifact(request, runId) {
  const { artifacts } = await (await request(`actions/runs/${runId}/artifacts?name=${STATE_ARTIFACT}`)).json()
  const newest = artifacts.filter((artifact) => !artifact.expired).sort((a, b) => b.id - a.id)[0]
  if (!newest) return null
  try {
    const [file] = await downloadArchive(request, `actions/artifacts/${newest.id}/zip`, STATE_FILE)
    return parseState(file?.text)
  } catch (error) {
    // A refused request is no damaged artifact: starting empty would replace a good history.
    if (error.status && ![404, 410].includes(error.status)) throw error
    return null
  }
}

/**
 * The results of the newest execution of this workflow on main that has them. `note` says so when an artifact was unusable.
 * Only main, because runs on other branches can come from changed code.
 */
export async function restoreState(request) {
  const response = await request(`actions/workflows/${WORKFLOW}/runs?branch=${STATE_BRANCH}&status=completed&per_page=10`)
  const { workflow_runs: runs } = await response.json()
  const own = runs.filter((run) => run.head_branch === STATE_BRANCH && ['schedule', 'workflow_dispatch'].includes(run.event))
  for (const run of own) {
    const state = await readStateArtifact(request, run.id)
    if (!state) continue
    const note = run === own[0] ? null : `The last execution left no usable results, so those of run ${Number(run.id)} were used.`
    return { state, note }
  }
  return { state: { runs: {} }, note: 'No usable results of earlier executions were found, so this one started from nothing.' }
}

function readState(file) {
  if (!existsSync(file)) return { runs: {} }
  const state = parseState(readFileSync(file, 'utf8'))
  if (!state) throw new Error(`${file} is not a state file of this script.`)
  return state
}

/** Adds the results of the newest runs that are not in the state yet. Stops early when GitHub limits the requests. */
export async function evaluateNewRuns(request, state, candidates, maxRuns) {
  const open = candidates.filter((run) => state.runs[run.id]?.attempt !== run.attempt)
  const queue = open.slice(0, maxRuns)
  const tried = queue.length
  const problems = []
  let stopped = false
  async function worker() {
    for (let run = queue.shift(); run; run = queue.shift()) {
      try {
        const result = await evaluateRun(request, run)
        state.runs[run.id] = { attempt: run.attempt, at: run.at, shards: result?.shards ?? 0, tests: result?.tests ?? null }
      } catch (error) {
        problems.push(`run ${run.id}: ${error.message}`)
        // Logs that are gone stay gone; everything else is tried again on the next day.
        if ([404, 410].includes(error.status)) state.runs[run.id] = { attempt: run.attempt, at: run.at, shards: 0, tests: null }
        if ([403, 429].includes(error.status)) {
          stopped = true
          queue.length = 0
        }
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_DOWNLOADS }, worker))
  return { tried, problems, stopped, missing: open.filter((run) => state.runs[run.id]?.attempt !== run.attempt).length }
}

async function publishIssue(request, report, body) {
  const issues = await (await request(`issues?labels=${ISSUE_LABEL}&creator=github-actions%5Bbot%5D&state=all&per_page=100`)).json()
  const plan = planIssue(issues, report)
  if (plan.action === 'update') {
    await request(`issues/${plan.number}`, { method: 'PATCH', body: { title: ISSUE_TITLE, body, state: plan.state } })
  } else if (plan.action === 'create') {
    const label = { name: ISSUE_LABEL, color: 'fbca04', description: 'Report of flaky UI and unit tests, written by flaky-report.yaml' }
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
      restore: { type: 'boolean', default: false },
      publish: { type: 'boolean', default: false },
    },
  })
  const repo = process.env.GITHUB_REPOSITORY || 'auto-core-platform/auto-core-platform'
  const request = createClient({ repo, token: process.env.GITHUB_TOKEN, apiUrl: process.env.GITHUB_API_URL })
  const now = Date.now()
  const days = Number(values.days)

  const { state, note } = values.restore ? await restoreState(request) : { state: values.state ? readState(values.state) : { runs: {} } }
  const known = Object.keys(state.runs).length
  const listed = await listCandidates(request, { now, days: days * 2 })
  const downloads = await evaluateNewRuns(request, state, listed, Number(values['max-runs']))
  for (const [id, run] of Object.entries(state.runs)) if (Date.parse(run.at) < now - HISTORY_DAYS * DAY_MS) delete state.runs[id]
  if (values.state) writeFileSync(values.state, JSON.stringify(state))
  console.error(`${known} runs known, ${listed.length} listed, ${downloads.missing} not evaluated yet, ${downloads.problems.length} problems`)
  for (const problem of downloads.problems.slice(0, 20)) console.error(problem)

  const report = rankFlakyTests(Object.entries(state.runs).map(([id, run]) => ({ id, ...run })), { now, days, listed })
  const body = toReport(report, { now, days, historyDays: HISTORY_DAYS, repoUrl: `https://github.com/${repo}` })
  const blocker = findPublishBlocker(report, { ...downloads, failed: downloads.problems.length })
  const summary = [note, blocker && `**Partial result, the issue stays as it is:** ${blocker}.`, body].filter(Boolean).join('\n\n')
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  else console.log(summary)
  // Red, so that somebody notices when the issue is no longer updated.
  if (blocker) throw new Error(`Partial result: ${blocker}.`)
  if (values.publish) await publishIssue(request, report, body)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
