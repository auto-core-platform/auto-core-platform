import { beforeEach, describe, expect, it } from 'vitest'
import { rowSizeEstimate } from './use-data-table-virtual'
import type { DataTableInfiniteView } from './use-data-table-infinite'
import { clearListScrollAnchors, rememberListRowSizes } from '@/lib/list-scroll-anchors'

const view = { restoreKey: 'list-a' } as DataTableInfiniteView

describe('rowSizeEstimate (AUT-4026)', () => {
  beforeEach(clearListScrollAnchors)

  it('uses the height measured on an earlier visit, so rows above the restored one add up as before', () => {
    rememberListRowSizes('list-a', [{ key: 'row-1', size: 68 }])
    const estimate = rowSizeEstimate(view, ['row-1', 'row-2'], 49)

    expect(estimate(0)).toBe(68)
    expect(estimate(1)).toBe(49)
  })

  it('keeps the plain estimate for another list and for offset tables', () => {
    rememberListRowSizes('list-b', [{ key: 'row-1', size: 68 }])

    expect(rowSizeEstimate(view, ['row-1'], 49)(0)).toBe(49)
    expect(rowSizeEstimate(undefined, ['row-1'], 49)(0)).toBe(49)
  })
})
