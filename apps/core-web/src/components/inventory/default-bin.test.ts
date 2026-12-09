import { describe, expect, it } from 'vitest'
import { isDefaultBin, presetReceiveBin, presetTargetBin } from './default-bin'

// Two warehouses (wh-1, wh-2), two bins each, plus a site-wide default.
const locations = [
  { id: 'wh-1', parent_id: null },
  { id: 'shelf-1', parent_id: 'wh-1' },
  { id: 'bin-1a', parent_id: 'shelf-1' },
  { id: 'bin-1b', parent_id: 'shelf-1' },
  { id: 'wh-2', parent_id: null },
  { id: 'bin-2a', parent_id: 'wh-2' },
  { id: 'bin-2b', parent_id: 'wh-2' },
]
const siteWide = { warehouse_root_id: null, location_id: 'bin-1b' }
const inWh2 = { warehouse_root_id: 'wh-2', location_id: 'bin-2b' }
const inWh1 = { warehouse_root_id: 'wh-1', location_id: 'bin-1b' }

describe('presetTargetBin (backend rule: warehouse default before site-wide)', () => {
  it.each([
    ['source warehouse has its own default', [inWh2, siteWide], 'bin-2a', 'bin-2b'],
    ['source warehouse has none: site-wide default', [inWh2, siteWide], 'bin-1a', 'bin-1b'],
    ['defaults of other warehouses are ignored without a site-wide one', [inWh2], 'bin-1a', ''],
    ['site-wide default in another warehouse is ignored', [siteWide], 'bin-2a', ''],
    ['default equals the source bin', [inWh1], 'bin-1b', ''],
    ['default bin no longer exists', [{ warehouse_root_id: null, location_id: 'gone' }], 'bin-1a', ''],
    ['no defaults', [], 'bin-1a', ''],
    ['no defaults loaded', undefined, '', ''],
    ['no source bin yet: site-wide default', [inWh2, siteWide], '', 'bin-1b'],
  ])('%s', (_name, defaults, fromId, expected) => {
    expect(presetTargetBin(defaults, fromId, locations)).toBe(expected)
  })
})

describe('presetReceiveBin', () => {
  it.each([
    ['site-wide default wins', [inWh2, siteWide], 'bin-1b'],
    ['a single warehouse default is unambiguous', [inWh2], 'bin-2b'],
    ['several warehouse defaults are ambiguous', [inWh1, inWh2], ''],
    ['no defaults', [], ''],
  ])('%s', (_name, defaults, expected) => {
    expect(presetReceiveBin(defaults, locations)).toBe(expected)
  })
})

describe('isDefaultBin', () => {
  it('marks only bins that are a stored default', () => {
    expect(isDefaultBin([inWh2], 'bin-2b')).toBe(true)
    expect(isDefaultBin([inWh2], 'bin-2a')).toBe(false)
    expect(isDefaultBin(undefined, '')).toBe(false)
  })
})
