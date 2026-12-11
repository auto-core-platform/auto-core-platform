// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { buildShardWeights, collectFileDurations } from './update-e2e-shard-weights.mjs'

function result(duration: number) {
  return { duration, status: 'passed' }
}

const attemptOne = {
  suites: [
    {
      file: 'a.spec.ts',
      specs: [
        { id: 'a1', file: 'a.spec.ts', tests: [{ projectName: 'chromium', results: [result(1500), result(900)] }] },
        { id: 'a2', file: 'a.spec.ts', tests: [{ projectName: 'chromium', results: [result(2000)] }] },
      ],
      suites: [
        {
          file: 'a.spec.ts',
          specs: [{ id: 'a3', file: 'a.spec.ts', tests: [{ projectName: 'chromium', results: [result(500)] }] }],
        },
      ],
    },
    {
      file: 'nested/b.spec.ts',
      specs: [
        { id: 'b1', file: 'nested/b.spec.ts', tests: [{ projectName: 'chromium-pwa', results: [result(250)] }] },
        { id: 'b2', file: 'nested/b.spec.ts', tests: [{ projectName: 'chromium-pwa', results: [] }] },
      ],
    },
  ],
}

/** The retry run (attempt-2) re-runs a1; its time must not be added a second time. */
const attemptTwo = {
  suites: [
    {
      file: 'a.spec.ts',
      specs: [{ id: 'a1', file: 'a.spec.ts', tests: [{ projectName: 'chromium', results: [result(9000)] }] }],
    },
  ],
}

describe('update-e2e-shard-weights', () => {
  it('sums the first result of each test per spec file, nested suites included, once across reports', () => {
    expect(collectFileDurations([attemptOne, attemptTwo])).toEqual({
      'e2e/a.spec.ts': 4,
      'e2e/nested/b.spec.ts': 0.25,
    })
  })

  it('rounds to whole seconds (at least 1), keeps unmeasured weights and drops deleted specs', () => {
    const weights = buildShardWeights(
      ['e2e/b.spec.ts', 'e2e/a.spec.ts', 'e2e/c.spec.ts', 'e2e/d.spec.ts'],
      { 'e2e/a.spec.ts': 4.4, 'e2e/b.spec.ts': 0.25, 'e2e/deleted.spec.ts': 30 },
      { 'e2e/c.spec.ts': 12, 'e2e/deleted.spec.ts': 40 },
    )
    expect(weights).toEqual({ 'e2e/a.spec.ts': 4, 'e2e/b.spec.ts': 1, 'e2e/c.spec.ts': 12 })
    expect(Object.keys(weights)).toEqual(['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts'])
  })
})
