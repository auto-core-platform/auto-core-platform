#!/usr/bin/env node
/**
 * Resolves the most recent non-expired `main-startup-baseline-*` artifact published by a main run,
 * so a PR can download main's measured startup bundle and check for growth against it.
 *
 * Outputs `found` and `run_id` to GITHUB_OUTPUT. Never fails the job: when no artifact is available
 * the guard falls back to the recorded constant. Exit codes: 0 always (resolution is best-effort),
 * 2 on usage error.
 */
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const USAGE = 'Usage: node tools/resolve-main-startup-baseline.mjs --artifact <name>'

function parseArgs(argv) {
  let artifact
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--artifact') artifact = argv[(i += 1)]
  }
  return { artifact }
}

/** Waiting times before the second and third attempt. */
const RETRY_DELAYS_MS = [2_000, 5_000]
const REQUEST_TIMEOUT_MS = 15_000

/** Get the JSON body; network errors, 429 and 5xx are tried again. Returns null (and logs why) when it fails for good. */
async function fetchJsonWithRetry(url, init, fetchImpl, sleep) {
  for (let attempt = 0; ; attempt += 1) {
    let reason
    let retry = true
    try {
      const res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      if (res.ok) return await res.json()
      reason = `HTTP ${res.status}`
      retry = res.status === 429 || res.status >= 500
    } catch (error) {
      reason = String(error?.cause?.message ?? error?.message ?? error)
    }
    console.warn(`Looking up main's startup baseline failed (attempt ${attempt + 1}): ${reason}`)
    if (!retry || attempt >= RETRY_DELAYS_MS.length) return null
    await sleep(RETRY_DELAYS_MS[attempt])
  }
}

/**
 * @param {{repo: string, token: string, artifact: string, apiUrl?: string, fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<unknown>}} input
 * @returns {Promise<{found: boolean, runId: string, artifactId: string}>}
 */
export async function resolveMainBaselineArtifact(input) {
  const { repo, token, artifact, apiUrl = 'https://api.github.com', fetchImpl = fetch, sleep = setTimeout } = input
  const empty = { found: false, runId: '', artifactId: '' }
  if (!repo || !token || !artifact) return empty
  const url = `${apiUrl}/repos/${repo}/actions/artifacts?name=${encodeURIComponent(artifact)}&per_page=20`
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  const body = await fetchJsonWithRetry(url, { headers }, fetchImpl, sleep)
  if (!body) return empty
  const candidates = (body.artifacts ?? [])
    .filter((a) => !a.expired && a.workflow_run?.id)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
  const newest = candidates[0]
  if (!newest) return empty
  return { found: true, runId: String(newest.workflow_run.id), artifactId: String(newest.id) }
}

function writeOutput(values) {
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`).join('\n')
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`)
  }
  console.log(lines)
}

async function main() {
  const { artifact } = parseArgs(process.argv.slice(2))
  if (!artifact) {
    console.error(USAGE)
    process.exit(2)
  }
  const result = await resolveMainBaselineArtifact({
    repo: process.env.GITHUB_REPOSITORY ?? '',
    token: process.env.GITHUB_TOKEN ?? '',
    artifact,
    apiUrl: process.env.GITHUB_API_URL,
  })
  writeOutput({ found: result.found ? 'true' : 'false', run_id: result.runId })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
