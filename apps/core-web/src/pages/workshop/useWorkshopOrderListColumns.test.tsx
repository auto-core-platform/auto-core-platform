import { render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { TFunction } from 'i18next'

import { useWorkshopOrderListColumns } from './useWorkshopOrderListColumns'

const t = ((key: string) => key) as unknown as TFunction<'workshop'>

function columnIds(names: ReadonlyMap<string, string> | null) {
  const { result } = renderHook(() =>
    useWorkshopOrderListColumns(t, t as unknown as never, names),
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

describe('useWorkshopOrderListColumns status column (AUT-4582)', () => {
  function renderStatusCell(warrantyApprovalExpired: boolean) {
    const { result } = renderHook(() => useWorkshopOrderListColumns(t, t as unknown as never, null))
    const column = result.current.find((c) => 'accessorKey' in c && c.accessorKey === 'status')
    const cell = column?.cell as (context: unknown) => React.ReactNode
    render(<>{cell({ row: { original: { status: 'INTAKE', warrantyApprovalExpired } } })}</>)
  }

  it('marks an order whose manufacturer approval expired', () => {
    renderStatusCell(true)
    expect(screen.getByText('orders.list.approvalExpired')).toBeInTheDocument()
  })

  it('shows no mark without an expired approval', () => {
    renderStatusCell(false)
    expect(screen.queryByText('orders.list.approvalExpired')).not.toBeInTheDocument()
  })
})
