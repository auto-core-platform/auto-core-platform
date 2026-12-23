// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import * as playwrightTest from '@playwright/test'
import * as throttledTest from '../e2e-burn-in/throttled-test'
import BurnInReporter from '../e2e-burn-in/reporter.mjs'
import { planBurnIn, toBurnInSummary } from './run-burn-in.mjs'

describe('planBurnIn', () => {
  it('takes the shortest specs first and names the ones over the budget', () => {
    const weights = { 'e2e/heavy.spec.ts': 90, 'e2e/a.spec.ts': 20 }
    // The new spec has no weight yet and counts with the default of 15.
    expect(planBurnIn(['e2e/heavy.spec.ts', 'e2e/a.spec.ts', 'e2e/new.spec.ts'], weights, 100)).toEqual({
      selected: ['e2e/new.spec.ts', 'e2e/a.spec.ts'],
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

const passed = { project: 'chromium', file: 'a.spec.ts', title: 'works', planned: 10, runs: 10, failures: 0, error: null }

describe('toBurnInSummary', () => {
  it('lists failing tests with failures out of runs and the first error line', () => {
    const flaky = { ...passed, title: 'a | b', failures: 3, error: 'a.spec.ts:7: \u001b[31mError: too early\u001b[39m\nsecond line' }
    const summary = toBurnInSummary({ errors: [], tests: [passed, flaky] }, [])
    expect(summary).toContain('1 of 2 tests are flaky or broken (advisory)')
    expect(summary).toContain('| a.spec.ts › a \\| b (chromium) | 3/10 | a.spec.ts:7: Error: too early |')
    expect(summary).not.toContain('works')
  })

  it('names left out specs and tests the time limit cut off', () => {
    const summary = toBurnInSummary({ errors: [], tests: [passed, { ...passed, title: 'other', runs: 4 }] }, ['e2e/heavy.spec.ts'])
    expect(summary).toContain('- `a.spec.ts`: 14 of 20 test runs')
    expect(summary).toContain('- `e2e/heavy.spec.ts`')
  })

  it('never reports success when nothing ran', () => {
    const summary = toBurnInSummary({ errors: ['Timed out waiting for the web server'], tests: [] }, [])
    expect(summary).toContain('did not run any test')
    expect(summary).toContain('Timed out waiting for the web server')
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
    const runs = [runOf('passed'), runOf('failed', { error }), runOf('timedOut', { error: { message: 'Timeout' } }), runOf('interrupted'), runOf('skipped'), runOf(null)]
    const reporter = new BurnInReporter({ outputFile })
    reporter.onBegin({}, { allTests: () => [...runs, { ...runOf('skipped'), expectedStatus: 'skipped', titlePath: () => ['', 'chromium', 'a.spec.ts', 'skipped'] }] })
    reporter.onEnd()
    expect(JSON.parse(readFileSync(outputFile, 'utf8'))).toEqual({
      errors: [],
      tests: [{ project: 'chromium', file: 'a.spec.ts', title: 'group › works', planned: 6, runs: 3, failures: 2, error: 'a.spec.ts:7: Error: too early' }],
    })
    rmSync(dir, { recursive: true })
  })
})

describe('throttled-test', () => {
  it('replaces only `test`, so that the specs find every other export', () => {
    const throttledExports: Record<string, unknown> = { ...throttledTest }
    const replaced = Object.entries(playwrightTest).filter(([name, value]) => throttledExports[name] !== value)
    expect(replaced.map(([name]) => name).filter((name) => name !== 'default')).toEqual(['test'])
    expect(toBurnInSummary({ errors: [], tests: [passed] }, [])).toContain(`${throttledTest.CPU_SLOWDOWN}x slower CPU`)
  })
})
