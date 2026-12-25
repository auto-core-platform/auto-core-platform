// @vitest-environment node
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as playwrightTest from '@playwright/test'
import * as throttledTest from '../e2e-burn-in/throttled-test'
import BurnInReporter from '../e2e-burn-in/reporter.mjs'
import { UNMOCKED_API_ANNOTATION, recordUnmockedApi } from '../e2e-burn-in/unmocked-api'
import { describeUnmockedApi } from '../e2e/fixtures/unmocked-api-message'
import { UNMOCKED_API_HEADER, e2eMarkUnmockedApiPlugin } from '../vite-plugins/e2e-mark-unmocked-api'
import { mergeResults, planBurnIn, planParts, readPart, toBurnInSummary, unknownSpecs } from './run-burn-in.mjs'

describe('planBurnIn', () => {
  it('takes the shortest specs first and names the ones over the budget', () => {
    const weights = { 'e2e/heavy.spec.ts': 90, 'e2e/a.spec.ts': 20 }
    // The new spec has no weight yet and counts with the default of 24, more than the 20 of a.spec.ts.
    expect(planBurnIn(['e2e/heavy.spec.ts', 'e2e/a.spec.ts', 'e2e/new.spec.ts'], weights, 100)).toEqual({
      selected: ['e2e/a.spec.ts', 'e2e/new.spec.ts'],
      leftOut: ['e2e/heavy.spec.ts'],
    })
  })

  it('still runs a single spec that is over the budget', () => {
    expect(planBurnIn(['e2e/heavy.spec.ts'], { 'e2e/heavy.spec.ts': 900 }, 100)).toEqual({ selected: ['e2e/heavy.spec.ts'], leftOut: [] })
  })

  it('plans nothing without changed specs', () => {
    expect(planBurnIn([], {})).toEqual({ selected: [], leftOut: [] })
  })
})

describe('planParts', () => {
  const planOf = (seconds: number) => planParts(['e2e/a.spec.ts'], { 'e2e/a.spec.ts': seconds })

  it.each([
    [9, [10]],
    [19, [10]],
    [36, [5, 5]],
    [43, [4, 3, 3]],
    [94, [2, 2, 2, 2, 2]],
    [152, [1, 1, 1, 1, 1, 1, 1, 1, 1, 1]],
  ])('splits the ten runs of %i s of test time into %j', (seconds, runs) => {
    expect(planOf(seconds)).toEqual(runs.map((times) => ({ runs: times, shard: '1/1' })))
  })

  it('splits the tests too when a single spec is over the budget', () => {
    expect(planOf(358)).toEqual(Array.from({ length: 10 }, () => [{ runs: 1, shard: '1/2' }, { runs: 1, shard: '2/2' }]).flat())
  })

  it('always plans ten runs of every shard', () => {
    for (let seconds = 1; seconds < 400; seconds += 1) {
      const parts = planOf(seconds)
      for (const shard of new Set(parts.map((part) => part.shard))) {
        expect(parts.filter((part) => part.shard === shard).reduce((sum, { runs }) => sum + runs, 0)).toBe(10)
      }
    }
  })

  it('gives a new spec without a weight more parts than an average one', () => {
    expect(planParts(['e2e/new.spec.ts'], {}).map(({ runs }) => runs)).toEqual([3, 3, 2, 2])
  })
})

const passed = { project: 'chromium', file: 'e2e/a.spec.ts', title: 'works', planned: 10, runs: 10, failures: 0, error: null }

const onlyA = { selected: ['e2e/a.spec.ts'], leftOut: [] }

describe('mergeResults', () => {
  const part = (extra: object = {}) => ({ errors: [], tests: [{ ...passed, planned: 5, runs: 5, unmocked: { 'GET /api/x': 1 }, ...extra }] })

  it('adds up the runs of the same test and keeps the first error', () => {
    const { errors, tests } = mergeResults([part(), part({ failures: 2, error: 'too early', unmocked: { 'GET /api/x': 2, 'GET /api/y': 1 } })])
    expect(errors).toEqual([])
    expect(tests).toEqual([{ ...passed, failures: 2, error: 'too early', unmocked: { 'GET /api/x': 3, 'GET /api/y': 1 } }])
  })

  it('keeps tests apart that differ only in the project', () => {
    expect(mergeResults([part(), part({ project: 'chromium-mobile' })]).tests).toHaveLength(2)
  })

  it('never reports success when a part is missing or broke', () => {
    const merged = mergeResults([part(), null, { errors: ['Timed out'], tests: [] }])
    expect(merged.errors).toEqual(['Part 2 wrote no results, see its job log.', 'Part 3: Timed out'])
    expect(toBurnInSummary(merged, onlyA)).toContain('### UI burn-in incomplete: 5 of 5 runs (advisory)')
  })
})

describe('readPart', () => {
  it('treats a missing or half written file as a part without results', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'burn-in-parts-'))
    writeFileSync(path.join(dir, 'burn-in-results-1.json'), '{"errors":[],"tests":[]}')
    writeFileSync(path.join(dir, 'burn-in-results-2.json'), '{"errors":[],"tes')
    expect([1, 2, 3].map((number) => readPart(dir, number))).toEqual([{ errors: [], tests: [] }, null, null])
    rmSync(dir, { recursive: true })
  })
})

describe('unknownSpecs', () => {
  it('finds misspelled names and accepts both path styles', () => {
    expect(unknownSpecs('e2e/a.spec.ts apps/core-web/e2e/a.spec.ts\ne2e/typo.spec.ts', ['e2e/a.spec.ts'])).toEqual(['e2e/typo.spec.ts'])
  })
})

describe('toBurnInSummary', () => {
  it('reports success only when every planned run passed', () => {
    expect(toBurnInSummary({ errors: [], tests: [passed] }, onlyA)).toContain('### UI burn-in passed: 1 tests passed every run (advisory)')
  })

  it('lists failing tests with failures out of runs and the first error line', () => {
    const flaky = { ...passed, title: 'a | b', failures: 3, error: 'a.spec.ts:7: \u001b[31mError: too early\u001b[39m\nsecond line' }
    const summary = toBurnInSummary({ errors: [], tests: [passed, flaky] }, onlyA)
    expect(summary).toContain('1 of 2 tests are flaky or broken (advisory)')
    expect(summary).toContain('| e2e/a.spec.ts › a \\| b (chromium) | 3/10 | a.spec.ts:7: Error: too early |')
    expect(summary).not.toContain('works')
  })

  it('keeps a title with line breaks in one row', () => {
    const summary = toBurnInSummary({ errors: [], tests: [{ ...passed, title: 'a\nb', failures: 3, error: 'x' }] }, onlyA)
    expect(summary).toContain('| e2e/a.spec.ts › a b (chromium) | 3/10 | x |')
  })

  it('is incomplete when the time limit left tests without a run', () => {
    const notStarted = { ...passed, runs: 0 }
    const tests = [passed, { ...notStarted, title: 'second' }, { ...notStarted, title: 'third' }]
    const summary = toBurnInSummary({ errors: ['Timed out waiting 900s for the test suite to run'], tests }, onlyA)
    expect(summary).toContain('### UI burn-in incomplete: 10 of 30 runs (advisory)')
    expect(summary).toContain('**Did not finish**\n\n- `e2e/a.spec.ts`: 10 of 30 test runs')
    expect(summary).not.toContain('passed every run')
  })

  it('is incomplete when only an error outside of tests occurred', () => {
    expect(toBurnInSummary({ errors: ['worker crashed'], tests: [passed] }, onlyA)).toContain('incomplete: 10 of 10 runs')
  })

  it('says so when a failing run is incomplete too', () => {
    const summary = toBurnInSummary({ errors: [], tests: [{ ...passed, runs: 4, failures: 1, error: 'x' }] }, onlyA)
    expect(summary).toContain('1 of 1 tests are flaky or broken, incomplete: 4 of 10 runs (advisory)')
  })

  it('names selected specs without any test run and specs that were left out', () => {
    const plan = { selected: ['e2e/a.spec.ts', 'e2e/skipped.spec.ts'], leftOut: ['e2e/heavy.spec.ts'] }
    const summary = toBurnInSummary({ errors: [], tests: [passed] }, plan)
    expect(summary).toMatch(/No test ran[^\n]*\n\n- `e2e\/skipped\.spec\.ts`\n/)
    expect(summary).toMatch(/Left out[^\n]*\n\n- `e2e\/heavy\.spec\.ts`\n/)
  })

  it('names the unmocked requests of passing tests too', () => {
    const unmocked = { 'GET /api/me/sites': 10, 'POST /api/a|b': 4 }
    const summary = toBurnInSummary({ errors: [], tests: [passed, { ...passed, title: 'unmocked', unmocked }] }, onlyA)
    expect(summary).toContain('### UI burn-in passed')
    expect(summary).toContain('**API requests without a mock: 1 tests in 1 specs**')
    expect(summary).toContain('| e2e/a.spec.ts › unmocked (chromium) | GET /api/me/sites<br>POST /api/a\\|b (4/10) |')
    expect(summary).toContain('How to react')
    expect(toBurnInSummary({ errors: [], tests: [passed] }, onlyA)).not.toContain('without a mock')
  })

  it('never reports success when nothing ran', () => {
    const summary = toBurnInSummary({ errors: ['Timed out waiting for the web server'], tests: [] }, onlyA)
    expect(summary).toContain('did not run any test')
    expect(summary).toContain('Timed out waiting for the web server')
    expect(summary).toContain('- `e2e/a.spec.ts`')
  })
})

describe('BurnInReporter', () => {
  function runOf(status: string | null, extra: object = {}) {
    return {
      titlePath: () => ['', 'chromium', 'a.spec.ts', 'group', 'works'],
      location: { file: '/repo/e2e/a.spec.ts' },
      expectedStatus: 'passed',
      results: status === null ? [] : [{ status, ...extra }],
    }
  }

  it('counts failures out of the runs that finished', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'burn-in-reporter-'))
    const outputFile = path.join(dir, 'results.json')
    const error = { message: 'Error: too early\nCall log', location: { file: '/repo/e2e/a.spec.ts', line: 7 } }
    const annotations = [{ type: UNMOCKED_API_ANNOTATION, description: 'GET /api/x' }, { type: 'issue', description: 'AUT-1' }]
    const runs = [runOf('passed', { annotations }), runOf('failed', { error }), runOf('timedOut', { error: { message: 'Timeout' } }), runOf('interrupted'), runOf('skipped'), runOf(null)]
    const reporter = new BurnInReporter({ outputFile })
    reporter.onBegin({}, { allTests: () => [...runs, { ...runOf('skipped'), expectedStatus: 'skipped', titlePath: () => ['', 'chromium', 'a.spec.ts', 'skipped'] }] })
    reporter.onEnd()
    expect(JSON.parse(readFileSync(outputFile, 'utf8'))).toEqual({
      errors: [],
      tests: [{ project: 'chromium', file: 'e2e/a.spec.ts', title: 'group › works', planned: 6, runs: 3, failures: 2, error: 'a.spec.ts:7: Error: too early', unmocked: { 'GET /api/x': 1 } }],
    })
    rmSync(dir, { recursive: true })
  })
})

describe('throttled-test', () => {
  it('replaces only `test`, so that the specs find every other export', () => {
    const throttledExports: Record<string, unknown> = { ...throttledTest }
    const replaced = Object.entries(playwrightTest).filter(([name, value]) => throttledExports[name] !== value)
    expect(replaced.map(([name]) => name).filter((name) => name !== 'default')).toEqual(['test'])
    expect(toBurnInSummary({ errors: [], tests: [passed] }, onlyA)).toContain(`${throttledTest.CPU_SLOWDOWN}x slower CPU`)
  })
})

describe('recordUnmockedApi', () => {
  const requestOf = (url: string, method = 'GET') => ({ url: () => `http://localhost:5174${url}`, method: () => method })
  type FakeRequest = ReturnType<typeof requestOf>
  type Handler = (route: { fallback: () => Promise<void> }, request: FakeRequest) => Promise<void>
  const answer = (request: FakeRequest, status: number, headers: Record<string, string> = {}) => ({ request: () => request, status: () => status, headers: () => headers })
  const fromServer = { [UNMOCKED_API_HEADER]: 'true' }

  function record(pages: { evaluate: () => Promise<void> }[] = []) {
    const routes: { url: RegExp; handler: Handler }[] = []
    const context = Object.assign(new EventEmitter(), {
      pages: () => pages,
      route: async (url: RegExp, handler: Handler) => void routes.push({ url, handler }),
    })
    const recorder = recordUnmockedApi(context as unknown as Parameters<typeof recordUnmockedApi>[0])
    /** What Playwright does with a request that no mock took. */
    const reachRoute = async (request: FakeRequest) => {
      const fallback = vi.fn(async () => {})
      for (const { url, handler } of routes) if (url.test(request.url())) await handler({ fallback }, request)
      return fallback
    }
    return { context, recorder, reachRoute }
  }

  it('lists a request that no mock took before it is answered, and still sends it to the server', async () => {
    const { recorder, reachRoute } = record()
    expect(await reachRoute(requestOf('/api/orders?customer=1', 'POST'))).toHaveBeenCalledTimes(1)
    await reachRoute(requestOf('/api/me/sites'))
    await reachRoute(requestOf('/assets/api/x.js'))
    expect(await recorder.settle()).toEqual(['POST /api/orders'])
    expect([...recorder.withQuery]).toEqual(['POST /api/orders'])
  })

  it('accepts every request when a live backend answers', async () => {
    vi.stubEnv('E2E_LIVE_BACKEND', 'true')
    const { recorder, reachRoute } = record()
    await reachRoute(requestOf('/api/orders'))
    expect(await recorder.settle()).toEqual([])
    vi.unstubAllEnvs()
  })

  it('does not wait for the requests of a closed context', async () => {
    const { context, recorder } = record()
    context.emit('request', requestOf('/api/hanging'))
    context.emit('close')
    expect(await recorder.settle()).toEqual([])
  })

  it('lists the 502 of the web server without query values, not a mocked 502 or an answered request', async () => {
    const { context, recorder } = record()
    for (const [request, status, headers] of [
      [requestOf('/api/orders?customer=1', 'POST'), 502, fromServer],
      [requestOf('/api/mocked'), 502, {}],
      [requestOf('/api/live'), 200, fromServer],
    ] as const) {
      context.emit('request', request)
      context.emit('response', answer(request, status, headers))
    }
    expect(await recorder.settle()).toEqual(['POST /api/orders'])
  })

  it('waits after the test for an answer that is still on its way', async () => {
    const { context, recorder } = record()
    const request = requestOf('/api/late')
    context.emit('request', request)
    const settled = recorder.settle()
    context.emit('response', answer(request, 502, fromServer))
    expect(await settled).toEqual(['GET /api/late'])
  })

  it('asks the page again after a request that is already answered, because its answer can start the next', async () => {
    const rounds = [() => reply('/api/first', 200), () => reply('/api/next', 502, fromServer)]
    const { context, recorder } = record([{ evaluate: async () => rounds.shift()?.() }])
    const reply = (url: string, status: number, headers?: Record<string, string>) => {
      const request = requestOf(url)
      context.emit('request', request)
      context.emit('response', answer(request, status, headers))
    }
    expect(await recorder.settle()).toEqual(['GET /api/next'])
  })

  it('does not wait forever for a request that a spec leaves unanswered', async () => {
    vi.useFakeTimers()
    const { context, recorder } = record()
    context.emit('request', requestOf('/api/hanging'))
    const settled = recorder.settle()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await settled).toEqual([])
    vi.useRealTimers()
  })
})

describe('describeUnmockedApi', () => {
  const SCOPE = 'POST /api/auth/scope-context'

  it('names all requests first and suggests a mock that also matches a query', () => {
    const message = describeUnmockedApi(['GET /api/a', 'GET /api/b'], new Set(['GET /api/b']))
    expect(message.split('\n')[0]).toBe('No mock for GET /api/a, GET /api/b?...')
    expect(message).toContain("page.route(AutoCorePage.apiRouteMatcher('/api/a')")
    expect(message).toContain('vite-plugins/e2e-shell-api-defaults/')
    expect(message).not.toContain('mockScopeContextHandshake')
  })

  it('names the helper for the scope handshake, and no shell default for a POST', () => {
    const message = describeUnmockedApi([SCOPE], new Set())
    expect(message).toContain('mockScopeContextHandshake(page)')
    expect(message).not.toContain('apiRouteMatcher')
    expect(message).not.toContain('e2e-shell-api-defaults')
    expect(describeUnmockedApi(['POST /api/a', SCOPE], new Set())).toContain("apiRouteMatcher('/api/a')")
  })
})

describe('e2eMarkUnmockedApiPlugin', () => {
  function markedHeaders(url: string, enabled = true) {
    const setHeader = vi.fn()
    const use = (handler: (req: object, res: object, next: () => void) => void) => handler({ url }, { setHeader }, () => {})
    const hook = e2eMarkUnmockedApiPlugin(enabled).configurePreviewServer as unknown as (server: object) => void
    hook({ middlewares: { use } })
    return setHeader.mock.calls
  }

  it('marks only /api responses', () => {
    expect(markedHeaders('/api/x?y=1')).toEqual([[UNMOCKED_API_HEADER, 'true']])
    expect(markedHeaders('/assets/api.js')).toEqual([])
    expect(markedHeaders('/api/x', false)).toEqual([])
  })
})
