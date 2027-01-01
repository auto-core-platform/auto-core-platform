import { renderHook } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

import { useWorkshopOrderViewCounts } from '@/api/workshop-order-list'
import { useWorkshopOrderQuickFilter } from './WorkshopOrderQuickFilters'

vi.mock('@/api/workshop-order-list', () => ({ useWorkshopOrderViewCounts: vi.fn() }))

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const mine = { field: 'serviceAdvisorId', value: 'me' }
const all = { field: 'status', value: 'all' }

function emptyMessage(filters: { field: string; value: string }[], allCount: number, search?: string) {
  vi.mocked(useWorkshopOrderViewCounts).mockReturnValue({ all: { count: allCount, isCapped: false } })
  const { result } = renderHook(() =>
    useWorkshopOrderQuickFilter({ page: 1, pageSize: 50, filters, search }, vi.fn(), t, { orders: [], tableProps: { isFetching: false } }),
  )
  return result.current.emptyState(false, 'create')
}

describe('empty order list with only "Meine" (AUT-4906)', () => {
  it.each([
    ['the open view', [mine]],
    ['the view of all orders', [mine, all]],
  ])('explains the linked employee in %s and offers no new order', (_view, filters) => {
    expect(emptyMessage(filters, 0)).toEqual({ message: 'serviceAdvisor.emptyMine', whenFiltered: true })
  })

  it('still names matches in the other views', () => {
    expect(emptyMessage([mine], 3)?.message).toBe('orders.list.emptyOpenElsewhere')
  })

  it.each([
    ['another filter', [mine, { field: 'mechanicId', value: 'm1' }], undefined],
    ['a search', [mine], 'Golf'],
    ['a person', [{ field: 'serviceAdvisorId', value: 'e1' }], undefined],
  ])('keeps the usual text with %s', (_case, filters, search) => {
    expect(emptyMessage(filters, 0, search)?.message).toBe('orders.list.emptyFiltered')
  })
})
