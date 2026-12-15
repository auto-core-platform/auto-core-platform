import { describe, expect, it } from 'vitest'

import { splitLeaveRangeByYear } from './leave-edit-split'

describe('splitLeaveRangeByYear', () => {
  it('keeps a range within one year whole', () => {
    expect(splitLeaveRangeByYear('2026-12-23', '2026-12-31')).toEqual([{ startOn: '2026-12-23', endOn: '2026-12-31' }])
  })

  it('splits at New Year', () => {
    expect(splitLeaveRangeByYear('2026-12-23', '2027-01-05')).toEqual([
      { startOn: '2026-12-23', endOn: '2026-12-31' },
      { startOn: '2027-01-01', endOn: '2027-01-05' },
    ])
  })

  it('splits over several years', () => {
    expect(splitLeaveRangeByYear('2026-12-30', '2028-01-02')).toEqual([
      { startOn: '2026-12-30', endOn: '2026-12-31' },
      { startOn: '2027-01-01', endOn: '2027-12-31' },
      { startOn: '2028-01-01', endOn: '2028-01-02' },
    ])
  })

  it('does not split an invalid or reversed range', () => {
    expect(splitLeaveRangeByYear('2026-12-30', '2026-12-28')).toEqual([{ startOn: '2026-12-30', endOn: '2026-12-28' }])
    expect(splitLeaveRangeByYear('', '2027-01-05')).toEqual([{ startOn: '', endOn: '2027-01-05' }])
  })
})
