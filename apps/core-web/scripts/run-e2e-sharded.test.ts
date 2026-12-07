// @vitest-environment node
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assignBalancedShards,
  discoverUiSmokeSpecs,
  loadShardWeights,
  parseShardArgs,
  toTestListEntries,
} from './run-e2e-sharded.mjs'

const webRoot = path.resolve(import.meta.dirname, '..')

describe('run-e2e-sharded', () => {
  it('assigns every discovered UI smoke spec to exactly one shard across 4 shards', () => {
    const allSpecs = discoverUiSmokeSpecs(webRoot)
    const weights = loadShardWeights()
    const shards = assignBalancedShards(allSpecs, 4, weights)

    expect(allSpecs.length).toBeGreaterThan(150)
    expect(shards).toHaveLength(4)
    for (const shard of shards) {
      expect(shard.length).toBeGreaterThan(0)
    }

    const flattened = shards.flat()
    expect(new Set(flattened).size).toBe(allSpecs.length)
    expect([...flattened].sort()).toEqual(allSpecs)
    expect(flattened.some((f) => f.includes('/visual/') || f.endsWith('.visual.spec.ts'))).toBe(false)
  })

  it('places the heaviest UI smoke specs into separate shards via LPT', () => {
    const allSpecs = discoverUiSmokeSpecs(webRoot)
    const weights = loadShardWeights()
    const shards = assignBalancedShards(allSpecs, 4, weights)

    const heaviest = [
      'e2e/operational-compact-texts-phone.spec.ts',
      'e2e/tyre-storage.spec.ts',
      'e2e/settings.spec.ts',
      'e2e/a11y-smoke.spec.ts',
    ]

    const assignedBins = heaviest.map((spec) => shards.findIndex((shard) => shard.includes(spec)))
    expect(new Set(assignedBins).size).toBe(4)
  })

  it('strips the e2e/ prefix for Playwright --test-list entries', () => {
    expect(toTestListEntries(['e2e/tyre-storage.spec.ts', 'e2e/nested/foo.spec.ts'])).toEqual([
      'tyre-storage.spec.ts',
      'nested/foo.spec.ts',
    ])
  })

  it('parses positional and flag shard arguments and rejects invalid inputs', () => {
    expect(parseShardArgs(['2', '4'])).toEqual({ index: 2, count: 4, extraArgs: [] })
    expect(parseShardArgs(['--shard=3/4', '--list'])).toEqual({
      index: 3,
      count: 4,
      extraArgs: ['--list'],
    })
    expect(() => parseShardArgs(['0', '4'])).toThrow(RangeError)
    expect(() => parseShardArgs(['5', '4'])).toThrow(RangeError)
    expect(() => parseShardArgs(['--shard=1/0'])).toThrow(RangeError)
    expect(() => parseShardArgs([])).toThrow(RangeError)
  })
})
