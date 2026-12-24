// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { toBaseTestList } from './burn-in-compare.mjs'
import { decideBurnIn, findCandidates, readLimit, toDecisionSummary, type BurnInTest } from './burn-in-decision.mjs'
import recordedCases from './burn-in-decision.fixtures.json' with { type: 'json' }

const testWith = (failures: number, extra: Partial<BurnInTest> = {}): BurnInTest => ({
  project: 'chromium',
  file: 'e2e/a.spec.ts',
  title: 'group › works',
  planned: 10,
  runs: 10,
  failures,
  error: failures > 0 ? 'a.spec.ts:7: Error: too early' : null,
  ...extra,
})
const baseWith = (...tests: BurnInTest[]) => ({ listed: tests, tests })
const decideOne = (...args: Parameters<typeof decideBurnIn>) => {
  const { wouldBlock, tests } = decideBurnIn(...args)
  return { wouldBlock, verdicts: tests.map((test) => test.verdict) }
}

describe('decideBurnIn', () => {
  it('blocks a test that reaches the limit only with the change', () => {
    const decision = decideBurnIn({ tests: [testWith(5)], base: baseWith(testWith(4)) })
    expect(decision.wouldBlock).toBe(true)
    expect(decision.tests).toEqual([expect.objectContaining({ verdict: 'introduced', failures: 5, runs: 10, base: { failures: 4, runs: 10 } })])
  })

  it('only warns about an inherited failure', () => {
    expect(decideOne({ tests: [testWith(10)], base: baseWith(testWith(5)) })).toEqual({ wouldBlock: false, verdicts: ['inherited'] })
  })

  it('blocks a new test, also when its spec has other tests on the base commit', () => {
    expect(decideOne({ tests: [testWith(6)], base: baseWith() })).toEqual({ wouldBlock: true, verdicts: ['new'] })
    expect(decideOne({ tests: [testWith(6)], base: baseWith(testWith(9, { title: 'other' })) })).toEqual({ wouldBlock: true, verdicts: ['new'] })
  })

  it('keeps the projects of a test apart', () => {
    expect(decideOne({ tests: [testWith(6)], base: baseWith(testWith(9, { project: 'chromium-mobile' }), testWith(0)) }).verdicts).toEqual(['introduced'])
  })

  it('only warns about a test without all ten runs', () => {
    const unfinished = testWith(9, { runs: 9 })
    expect(findCandidates([unfinished])).toEqual([])
    expect(decideOne({ tests: [unfinished], base: baseWith() })).toEqual({ wouldBlock: false, verdicts: ['unfinished'] })
  })

  it.each([
    ['broke', null],
    ['did not finish', baseWith(testWith(0, { runs: 7 }))],
    ['has no result for a test that exists there', { listed: [testWith(0)], tests: [] }],
  ])('only warns when the comparison %s', (_name, base) => {
    expect(decideOne({ tests: [testWith(10)], base })).toEqual({ wouldBlock: false, verdicts: ['unknown'] })
  })

  it('only warns about rare failures and leaves passing tests out', () => {
    expect(decideOne({ tests: [testWith(4), testWith(0, { title: 'fine' })], base: baseWith() })).toEqual({ wouldBlock: false, verdicts: ['rare'] })
  })

  it('compares every test when the limit is 0', () => {
    expect(readLimit({ BURN_IN_LIMIT: '0' })).toBe(0)
    expect(readLimit({ BURN_IN_LIMIT: '' })).toBeUndefined()
    expect(decideOne({ tests: [testWith(0)], base: baseWith(testWith(0)), limit: 0 })).toEqual({ wouldBlock: false, verdicts: ['inherited'] })
  })
})

/**
 * Real burn-in results of 2026-12-24 (see the run ids). The base results are runs of the same tests before the pull request:
 * #3610 against the run of #3634, #3679 against the run of #3415, which brought the test.
 */
describe('recorded pull requests', () => {
  const decideCase = (pr: number) => {
    const recorded = recordedCases.find((entry) => entry.pr === pr)
    if (!recorded) throw new Error(`no fixture for #${pr}`)
    return decideOne({ tests: recorded.head, base: baseWith(...(recorded.base as BurnInTest[])) })
  }

  it.each([
    [3415, true, ['new']],
    [3610, true, ['introduced', 'introduced']],
    [3679, false, ['inherited']],
  ])('#%i: would block %s', (pr, wouldBlock, verdicts) => {
    expect(decideCase(pr)).toEqual({ wouldBlock, verdicts })
  })
})

describe('readLimit', () => {
  it.each(['abc', '-1', '11', '2.5', ' '])('refuses %j', (value) => {
    expect(() => readLimit({ BURN_IN_LIMIT: value })).toThrow('whole number from 0 to 10')
  })
})

describe('toDecisionSummary', () => {
  it('keeps a title with line breaks in one row', () => {
    const summary = toDecisionSummary(decideBurnIn({ tests: [testWith(9, { title: 'a\r\nb\nc' })], base: baseWith() }))
    expect(summary).toContain('| e2e/a.spec.ts › a b c (chromium) | 9/10 |')
  })

  it('shows the counts on both sides and why', () => {
    const tests = [testWith(9, { title: 'a | b' }), testWith(2, { title: 'rare' })]
    const summary = toDecisionSummary(decideBurnIn({ tests, base: baseWith(testWith(1, { title: 'a | b' })) }))
    expect(summary).toContain('would block because of 1 tests (report only)')
    expect(summary).toContain('| e2e/a.spec.ts › a \\| b (chromium) | 9/10 | 1/10 | **would block**: fails only with this change |')
    expect(summary).toContain('| e2e/a.spec.ts › rare (chromium) | 2/10 | – | warning: below the limit |')
  })

  it('names a broken comparison', () => {
    const summary = toDecisionSummary({ ...decideBurnIn({ tests: [testWith(9)] }), problem: 'no build' })
    expect(summary).toContain('would not block')
    expect(summary).toContain('**The comparison broke:** no build')
  })
})

describe('toBaseTestList', () => {
  const listed = (titlePath: string[]) => ({ project: 'chromium', file: 'e2e/a.spec.ts', title: titlePath.join(' › '), titlePath })

  it('names only the tests to compare', () => {
    const wanted = listed(['group', 'works'])
    expect(toBaseTestList([wanted, listed(['group', 'other'])], [wanted])).toEqual(['[chromium] › a.spec.ts › group › works'])
  })

  it('runs the whole file for a title that --test-list would split', () => {
    const wanted = listed(['group', 'A › B'])
    expect(toBaseTestList([wanted], [wanted])).toEqual(['a.spec.ts'])
  })
})
