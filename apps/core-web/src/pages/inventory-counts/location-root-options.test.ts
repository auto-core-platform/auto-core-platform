import { describe, expect, it } from 'vitest'
import type { StorageLocation } from '@/api/locations'
import { buildLocationRootOptions } from './location-root-options'

const loc = (id: string, code: string, type: StorageLocation['type'], parent_id: string | null, stocks?: number): StorageLocation => ({
  id,
  code,
  name: code.toLowerCase(),
  type,
  parent_id,
  ...(stocks === undefined ? {} : { _count: { children: 0, stocks, countableStocks: stocks } }),
})

const LOCATIONS = [
  loc('lot', 'LOT', 'warehouse', null, 0),
  loc('b2', 'WH-VIE-01-A02', 'bin', 'wh', 3),
  loc('gen', 'WH-VIE-01-GEN', 'bin', 'wh', 0),
  loc('wh', 'WH-VIE-01', 'warehouse', null, 0),
  loc('b1', 'WH-VIE-01-A01', 'bin', 'wh', 12),
  loc('tire', 'WH-TIRE-01', 'warehouse', null, 0),
]
const all = () => true

describe('buildLocationRootOptions', () => {
  it('sorts by code, indents children below their parent and sums positions up the tree', () => {
    const options = buildLocationRootOptions(LOCATIONS, all)
    expect(options.map((o) => [o.code, o.depth, o.positions])).toEqual([
      ['LOT', 0, 0],
      ['WH-TIRE-01', 0, 0],
      ['WH-VIE-01', 0, 15],
      ['WH-VIE-01-A01', 1, 12],
      ['WH-VIE-01-A02', 1, 3],
      ['WH-VIE-01-GEN', 1, 0],
    ])
  })

  it('marks locations without stock as empty and keeps unknown counts selectable', () => {
    const options = buildLocationRootOptions([...LOCATIONS, loc('x', 'X-1', 'bin', null)], all)
    expect(options.filter((o) => o.empty).map((o) => o.code)).toEqual(['LOT', 'WH-TIRE-01', 'WH-VIE-01-GEN'])
    expect(options.find((o) => o.code === 'X-1')).toMatchObject({ positions: null, empty: false })
  })

  it('counts stock on hand, not stock rows: an emptied bin with rows at quantity 0 is empty', () => {
    const emptied: StorageLocation = { ...loc('e', 'E-1', 'bin', null), _count: { children: 0, stocks: 4, countableStocks: 0 } }
    expect(buildLocationRootOptions([emptied], all)).toMatchObject([{ code: 'E-1', positions: 0, empty: true }])
  })

  it('offers warehouses only without indentation when the filter says so', () => {
    const options = buildLocationRootOptions(LOCATIONS, (l) => l.type === 'warehouse')
    expect(options.map((o) => [o.code, o.depth])).toEqual([['LOT', 0], ['WH-TIRE-01', 0], ['WH-VIE-01', 0]])
    expect(options.find((o) => o.code === 'WH-VIE-01')?.positions).toBe(15)
  })

  it('search keeps matches with their ancestors and returns nothing for an unknown term', () => {
    expect(buildLocationRootOptions(LOCATIONS, all, 'a02').map((o) => o.code)).toEqual(['WH-VIE-01', 'WH-VIE-01-A02'])
    expect(buildLocationRootOptions(LOCATIONS, all, 'zzz')).toEqual([])
  })
})
