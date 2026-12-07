import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveMainBaselineArtifact } from './resolve-main-startup-baseline.mjs'

function jsonResponse(body, ok = true) {
  return { ok, json: async () => body }
}

test('returns the newest non-expired artifact run id', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), accept: init.headers.Accept })
    return jsonResponse({
      artifacts: [
        { id: 1, expired: false, created_at: '2026-12-01T00:00:00Z', workflow_run: { id: 100 } },
        { id: 2, expired: false, created_at: '2026-12-05T00:00:00Z', workflow_run: { id: 200 } },
        { id: 3, expired: true, created_at: '2026-12-06T00:00:00Z', workflow_run: { id: 300 } },
      ],
    })
  }
  const result = await resolveMainBaselineArtifact({
    repo: 'o/r',
    token: 'tok',
    artifact: 'main-startup-baseline-dist',
    fetchImpl,
  })
  assert.deepEqual(result, { found: true, runId: '200', artifactId: '2' })
  assert.match(calls[0].url, /\/repos\/o\/r\/actions\/artifacts\?name=main-startup-baseline-dist/)
  assert.equal(calls[0].accept, 'application/vnd.github+json')
})

test('falls back to not-found when every artifact is expired', async () => {
  const fetchImpl = async () =>
    jsonResponse({ artifacts: [{ id: 1, expired: true, created_at: 'x', workflow_run: { id: 1 } }] })
  const result = await resolveMainBaselineArtifact({ repo: 'o/r', token: 't', artifact: 'a', fetchImpl })
  assert.deepEqual(result, { found: false, runId: '', artifactId: '' })
})

test('falls back to not-found on HTTP error', async () => {
  const fetchImpl = async () => jsonResponse({}, false)
  const result = await resolveMainBaselineArtifact({ repo: 'o/r', token: 't', artifact: 'a', fetchImpl })
  assert.equal(result.found, false)
})

test('falls back to not-found when fetch throws', async () => {
  const fetchImpl = async () => {
    throw new Error('network down')
  }
  const result = await resolveMainBaselineArtifact({ repo: 'o/r', token: 't', artifact: 'a', fetchImpl })
  assert.equal(result.found, false)
})

test('falls back to not-found when required inputs are missing', async () => {
  const result = await resolveMainBaselineArtifact({ repo: '', token: '', artifact: '', fetchImpl: async () => jsonResponse({}) })
  assert.equal(result.found, false)
})
