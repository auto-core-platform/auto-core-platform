import { describe, expect, it } from 'vitest'

import type { StockTransfer } from '@/api/stock-transfers'
import {
  filterAndSortTransfers,
  filterTransfersByStatusAndTodo,
  hasStepForSite,
  listStatusFilterValue,
  showAllTransferStatuses,
  toggleTodoFilter,
  toggleTransferStatuses,
} from './stock-transfer-list-filters'

const open = { shippedQty: '3', receivedQty: '0', returnedQty: '0', returningQty: '0' }
const row = (status: StockTransfer['status'], fromSiteId = 'wien', toSiteId = 'graz', line: typeof open & { missingQty?: string } = open) =>
  ({ id: `${status}-${fromSiteId}`, status, fromSiteId, toSiteId, lines: [line] }) as unknown as StockTransfer

describe('stock transfer list filters', () => {
  it('WHEN no status filter is set THEN completed, rejected and cancelled are hidden', () => {
    const rows = ['REQUESTED', 'APPROVED', 'SHIPPED', 'COMPLETED', 'REJECTED', 'CANCELLED'].map((s) => row(s as StockTransfer['status']))
    expect(filterTransfersByStatusAndTodo(rows, [], null).map((r) => r.status)).toEqual(['REQUESTED', 'APPROVED', 'SHIPPED'])
    expect(filterTransfersByStatusAndTodo(rows, [{ field: 'status', value: 'ALL' }], null)).toHaveLength(6)
    expect(filterTransfersByStatusAndTodo(rows, [{ field: 'status', value: 'COMPLETED,CANCELLED' }], null)).toHaveLength(2)
  })

  it.each([
    ['REQUESTED', 'wien', true],
    ['APPROVED', 'wien', true],
    ['APPROVED', 'graz', false],
    ['SHIPPED', 'graz', true],
    ['SHIPPED', 'wien', false],
    ['COMPLETED', 'graz', false],
    ['REQUESTED', null, false],
  ] as const)('WHEN a %s transfer is checked for site %s THEN the step is %s', (status, site, expected) => {
    expect(hasStepForSite(row(status), site)).toBe(expected)
  })

  it.each([
    ['all on the way back', { ...open, returningQty: '3' }, 'graz', false],
    ['all on the way back', { ...open, returningQty: '3' }, 'wien', true],
    ['partly on the way back', { ...open, returningQty: '2' }, 'graz', true],
    ['partly on the way back', { ...open, returningQty: '2' }, 'wien', true],
  ] as const)('WHEN a shipped transfer is %s THEN the step for %s is %s', (_case, line, site, expected) => {
    expect(hasStepForSite(row('SHIPPED', 'wien', 'graz', line), site)).toBe(expected)
  })

  it.each([
    ['everything reported as not arrived', '3', 'wien', true],
    ['everything reported as not arrived', '3', 'graz', false],
    ['part reported as not arrived', '1', 'wien', true],
    ['part reported as not arrived', '1', 'graz', true],
  ])('WHEN %s (%s) THEN the step for %s is %s (AUT-3542)', (_case, missingQty, site, expected) => {
    expect(hasStepForSite(row('SHIPPED', 'wien', 'graz', { ...open, missingQty }), site)).toBe(expected)
  })

  it('WHEN the todo filter is on THEN only rows with a step for the active site stay', () => {
    const rows = [row('REQUESTED'), row('SHIPPED'), row('COMPLETED'), row('REQUESTED', 'linz')]
    const todo = [{ field: 'todo', value: '1' }]
    expect(filterTransfersByStatusAndTodo(rows, todo, 'wien').map((r) => r.id)).toEqual(['REQUESTED-wien'])
    expect(filterTransfersByStatusAndTodo(rows, todo, 'graz').map((r) => r.id)).toEqual(['SHIPPED-wien'])
  })

  it('WHEN statuses are toggled THEN the default open set is the start and an empty set means all', () => {
    expect(toggleTransferStatuses([], ['SHIPPED'])).toEqual([{ id: 'status', value: 'REQUESTED,APPROVED' }])
    expect(toggleTransferStatuses([], ['COMPLETED'])).toEqual([{ id: 'status', value: 'REQUESTED,APPROVED,SHIPPED,COMPLETED' }])
    expect(toggleTransferStatuses([{ id: 'status', value: 'SHIPPED' }], ['SHIPPED'])).toEqual([{ id: 'status', value: 'ALL' }])
    expect(toggleTransferStatuses([{ id: 'status', value: 'ALL' }], ['CANCELLED'])).toEqual([{ id: 'status', value: 'CANCELLED' }])
    expect(showAllTransferStatuses([{ id: 'status', value: 'SHIPPED' }])).toEqual([{ id: 'status', value: 'ALL' }])
  })

  it('WHEN todo is toggled twice THEN it is added then removed', () => {
    const on = toggleTodoFilter([])
    expect(on).toEqual([{ id: 'todo', value: '1' }])
    expect(toggleTodoFilter(on)).toEqual([])
  })

  it('WHEN the receipt filter is set without a status THEN completed transfers with a difference are found', () => {
    const lines = (returnedQty: string) => [{ shippedQty: '3', receivedQty: '2', returnedQty }]
    const rows = [
      { ...row('SHIPPED'), id: 'partial', lines: lines('0') },
      { ...row('COMPLETED'), id: 'diff', lines: lines('1') },
      { ...row('COMPLETED'), id: 'full', lines: [{ shippedQty: '3', receivedQty: '3', returnedQty: '0' }] },
    ] as unknown as StockTransfer[]
    const params = { search: '', sortField: undefined, sortDirection: undefined }
    const ids = (filters: { field: string; value: string }[]) =>
      filterAndSortTransfers(rows, { ...params, filters } as never, null).map((r) => r.id)
    expect(ids([{ field: 'receiptProgress', value: 'DIFFERENCE' }])).toEqual(['diff'])
    expect(ids([{ field: 'receiptProgress', value: 'PARTIAL,DIFFERENCE' }])).toEqual(['partial', 'diff'])
  })

  it('WHEN the receipt filter lifts the open view THEN the chips show all statuses and a chip then selects just that status', () => {
    const receipt = { id: 'receiptProgress', value: 'DIFFERENCE' }
    expect(listStatusFilterValue([receipt])).toBe('ALL')
    expect(listStatusFilterValue([receipt, { id: 'status', value: 'COMPLETED' }])).toBe('COMPLETED')
    expect(listStatusFilterValue([])).toBeUndefined()
    const next = toggleTransferStatuses([receipt], ['SHIPPED'])
    expect(next.find((filter) => filter.id === 'status')?.value).toBe('SHIPPED')
  })
})
