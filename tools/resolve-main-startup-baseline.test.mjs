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

const found = { artifacts: [{ id: 7, expired: false, created_at: 'x', workflow_run: { id: 70 } }] }

/** Answers in order; an Error is thrown. Records the calls and the waiting times. */
async function lookup(answers) {
  let calls = 0
  const waits = []
  const fetchImpl = async () => {
    const answer = answers[calls]
    calls += 1
    if (answer instanceof Error) throw answer
    return answer
  }
  const sleep = async (ms) => waits.push(ms)
  const result = await resolveMainBaselineArtifact({ repo: 'o/r', token: 't', artifact: 'a', fetchImpl, sleep })
  return { result, calls, waits }
}

const failure = (status) => ({ ok: false, status, json: async () => ({}) })

for (const [name, first] of [
  ['a network error', new Error('connect timeout')],
  ['HTTP 503', failure(503)],
  ['HTTP 429', failure(429)],
]) {
  test(`asks again after ${name}`, async () => {
    const { result, calls, waits } = await lookup([first, jsonResponse(found)])
    assert.deepEqual(result, { found: true, runId: '70', artifactId: '7' })
    assert.equal(calls, 2)
    assert.deepEqual(waits, [2000])
  })
}

test('falls back to not-found after three failed attempts and logs why', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {})
  const down = new Error('network down')
  const { result, calls } = await lookup([down, down, down])
  assert.equal(result.found, false)
  assert.equal(calls, 3)
  assert.match(String(warn.mock.calls.at(-1).arguments[0]), /attempt 3\): network down/)
})

test('does not ask again when GitHub refuses the request', async () => {
  const { result, calls } = await lookup([failure(403)])
  assert.equal(result.found, false)
  assert.equal(calls, 1)
})

test('falls back to not-found when required inputs are missing', async () => {
  const result = await resolveMainBaselineArtifact({ repo: '', token: '', artifact: '', fetchImpl: async () => jsonResponse({}) })
  assert.equal(result.found, false)
})
