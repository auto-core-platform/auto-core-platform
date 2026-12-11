// @vitest-environment node
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  assignBalancedShards,
  discoverUiSmokeSpecs,
  loadShardWeights,
  parseChangedSpecs,
  parseShardArgs,
  planShard,
  selectPullRequestUnits,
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

    const heaviest = Object.entries(weights)
      .sort(([fileA, a], [fileB, b]) => b - a || fileA.localeCompare(fileB))
      .slice(0, 4)
      .map(([file]) => file)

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

  describe('pull-request mode', () => {
    function spec(title: string, tags: string[], projects = ['chromium']) {
      return { title, file: '', line: 1, tags, tests: projects.map((projectName) => ({ projectName })) }
    }
    function file(name: string, specs: ReturnType<typeof spec>[], suites: unknown[] = []) {
      return { title: name, file: name, specs: specs.map((s) => ({ ...s, file: name })), suites }
    }
    const report = {
      suites: [
        file('a.spec.ts', [spec('a1', ['golden-auth']), spec('a2', [])], [
          { title: 'group', file: 'a.spec.ts', specs: [{ ...spec('a3', ['smoke'], ['chromium', 'chromium-pwa']), file: 'a.spec.ts' }] },
        ]),
        file('b.spec.ts', [spec('b1', []), spec('b2', ['golden-stock'])]),
        file('c.spec.ts', [spec('c1', ['golden-invoice']), spec(' padded', ['golden-invoice'])]),
      ],
    }
    const weights = { 'e2e/a.spec.ts': 40, 'e2e/b.spec.ts': 10 }

    it('keeps only existing, non-visual specs from the changed list, without the apps/core-web prefix', () => {
      const known = ['e2e/a.spec.ts', 'e2e/b.spec.ts']
      expect(
        parseChangedSpecs(' apps/core-web/e2e/b.spec.ts\ne2e/a.spec.ts apps/core-web/e2e/visual/x.visual.spec.ts e2e/gone.spec.ts e2e/a.spec.ts ', known),
      ).toEqual(['e2e/a.spec.ts', 'e2e/b.spec.ts'])
      expect(parseChangedSpecs(undefined, known)).toEqual([])
    })

    it('selects tagged tests per project and title path, and changed specs as whole files', () => {
      const { units, weights: unitWeights, testCount } = selectPullRequestUnits(report, ['e2e/b.spec.ts'], weights)
      expect(units).toEqual([
        'b.spec.ts',
        '[chromium] \u203a a.spec.ts \u203a a1',
        '[chromium] \u203a a.spec.ts \u203a group \u203a a3',
        '[chromium-pwa] \u203a a.spec.ts \u203a group \u203a a3',
        '[chromium] \u203a c.spec.ts \u203a c1',
        // A title that --test-list would trim cannot be addressed: its whole file runs.
        'c.spec.ts',
      ])
      expect(unitWeights['b.spec.ts']).toBe(10)
      expect(unitWeights['[chromium] \u203a a.spec.ts \u203a a1']).toBe(10)
      expect(unitWeights['[chromium] \u203a c.spec.ts \u203a c1']).toBe(7.5)
      expect(testCount).toBe(7)
    })

    it('splits the PR selection across shards without losing or repeating an entry', () => {
      const plans = [1, 2].map((index) =>
        planShard({ mode: 'pr', index, count: 2, changedSpecs: '', webRoot, weights, listTests: () => report }),
      )
      const all = plans.flatMap((plan) => plan.entries)
      expect(new Set(all).size).toBe(all.length)
      expect(all).toHaveLength(6)
      expect(plans.every((plan) => plan.entries.length > 0)).toBe(true)
    })

    it('runs every UI smoke spec in full mode and rejects an unknown mode', () => {
      const listTests = () => {
        throw new Error('full mode must not list tests')
      }
      const entries = [1, 2, 3].flatMap(
        (index) => planShard({ mode: 'full', index, count: 3, webRoot, weights: loadShardWeights(), listTests }).entries,
      )
      expect(entries.sort()).toEqual(toTestListEntries(discoverUiSmokeSpecs(webRoot)).sort())
      expect(() => planShard({ mode: 'smoke', index: 1, count: 1, webRoot, weights: {}, listTests })).toThrow(RangeError)
    })
  })
})
