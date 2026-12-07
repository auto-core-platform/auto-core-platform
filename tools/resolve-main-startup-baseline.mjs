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
import { fileURLToPath } from 'node:url'

const USAGE = 'Usage: node tools/resolve-main-startup-baseline.mjs --artifact <name>'

function parseArgs(argv) {
  let artifact
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--artifact') artifact = argv[(i += 1)]
  }
  return { artifact }
}

/**
 * @param {{repo: string, token: string, artifact: string, apiUrl?: string, fetchImpl?: typeof fetch}} input
 * @returns {Promise<{found: boolean, runId: string, artifactId: string}>}
 */
export async function resolveMainBaselineArtifact(input) {
  const { repo, token, artifact, apiUrl = 'https://api.github.com', fetchImpl = fetch } = input
  const empty = { found: false, runId: '', artifactId: '' }
  if (!repo || !token || !artifact) return empty
  const url = `${apiUrl}/repos/${repo}/actions/artifacts?name=${encodeURIComponent(artifact)}&per_page=20`
  let res
  try {
    res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
    })
  } catch {
    return empty
  }
  if (!res.ok) return empty
  const body = await res.json()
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
