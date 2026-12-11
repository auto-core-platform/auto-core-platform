import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import { useWorkshopOrderListColumns } from './useWorkshopOrderListColumns'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>
const actions = { onDismissPending: () => {}, onRetryPending: () => {}, onOpenOrder: () => {} }

function columnIds(names: ReadonlyMap<string, string> | null) {
  const { result } = renderHook(() =>
    useWorkshopOrderListColumns(t, t as unknown as never, actions, names),
  )
  return result.current.map((column) => ('accessorKey' in column ? column.accessorKey : column.id))
}

describe('useWorkshopOrderListColumns mechanic column', () => {
  it('shows the Mechaniker column for a user who can read the board', () => {
    expect(columnIds(new Map([['m1', 'Alex']]))).toContain('mechanicId')
  })
  it('leaves the Mechaniker column out for an order-read-only user (no names known)', () => {
    const ids = columnIds(null)
    expect(ids).not.toContain('mechanicId')
    expect(ids).toEqual(expect.arrayContaining(['plate', 'scheduledStartAt', 'total']))
  })
})
