import { describe, expect, it } from 'vitest'

import { statusesWithoutQuickFilter, toggleQuickFilter } from './data-table-status-quick-filters'
import { removeStatusFromColumnFilters } from './data-table-status-filter-chips'

const OPTIONS = [
  { key: 'draft', label: 'Entwürfe', statuses: ['DRAFT'] },
  { key: 'open', label: 'Offen', statuses: ['OPEN'] },
] as const

describe('toggleQuickFilter', () => {
  it('WHEN a quick filter is switched on THEN its statuses join the existing ones and other filters stay', () => {
    expect(toggleQuickFilter([{ id: 'search', value: 'x' }, { id: 'status', value: 'DRAFT' }], ['OPEN'])).toEqual([
      { id: 'search', value: 'x' },
      { id: 'status', value: 'DRAFT,OPEN' },
    ])
  })

  it('WHEN the last status is switched off THEN the status filter disappears', () => {
    expect(toggleQuickFilter([{ id: 'status', value: 'DRAFT' }], ['DRAFT'])).toEqual([])
  })

  it('WHEN a quick filter is switched off THEN only its statuses leave, e.g. CANCELLED stays', () => {
    expect(toggleQuickFilter([{ id: 'status', value: 'DRAFT,CANCELLED' }], ['DRAFT'])).toEqual([
      { id: 'status', value: 'CANCELLED' },
    ])
  })

  it('WHEN the URL holds a lowercase status THEN switching the quick filter off removes it instead of adding DRAFT', () => {
    expect(toggleQuickFilter([{ id: 'status', value: 'draft' }], ['DRAFT'])).toEqual([])
    expect(toggleQuickFilter([{ id: 'status', value: 'draft,cancelled' }], ['DRAFT'])).toEqual([
      { id: 'status', value: 'cancelled' },
    ])
  })

  it('WHEN there is no status filter yet THEN switching on creates it', () => {
    expect(toggleQuickFilter([], ['OPEN'])).toEqual([{ id: 'status', value: 'OPEN' }])
  })
})

describe('statusesWithoutQuickFilter', () => {
  it('WHEN the filter mixes covered and uncovered statuses THEN only the uncovered ones keep a removable chip', () => {
    expect(statusesWithoutQuickFilter('DRAFT,CANCELLED,ISSUED,OPEN', OPTIONS)).toBe('CANCELLED,ISSUED')
  })

  it('WHEN every status is covered or the filter is empty THEN no removable chip is left', () => {
    expect(statusesWithoutQuickFilter('DRAFT,OPEN', OPTIONS)).toBeUndefined()
    expect(statusesWithoutQuickFilter(undefined, OPTIONS)).toBeUndefined()
  })
})

describe('removeStatusFromColumnFilters', () => {
  it('WHEN a chip is removed THEN the lowercase URL value goes too', () => {
    expect(removeStatusFromColumnFilters([{ id: 'status', value: 'cancelled' }], 'CANCELLED')).toEqual([])
    expect(removeStatusFromColumnFilters([{ id: 'status', value: 'cancelled,DRAFT' }], 'CANCELLED')).toEqual([
      { id: 'status', value: 'DRAFT' },
    ])
  })
})
