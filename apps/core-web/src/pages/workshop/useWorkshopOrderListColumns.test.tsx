import { render, renderHook, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'

import { useWorkshopOrderListColumns } from './useWorkshopOrderListColumns'

const phone = vi.hoisted(() => ({ isMobile: false }))
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => phone.isMobile }))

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

describe('useWorkshopOrderListColumns safety defect mark (AUT-3197)', () => {
  function renderOrderCell(safetyDefectCount: number) {
    const { result } = renderHook(() => useWorkshopOrderListColumns(t, t as unknown as never, null))
    const column = result.current.find((c) => 'accessorKey' in c && c.accessorKey === 'orderNo')
    const cell = column?.cell as (context: unknown) => React.ReactNode
    render(<>{cell({ row: { original: { orderNo: 'WO-1', safetyDefectCount } } })}</>)
  }

  it('marks an order with an open safety defect', () => {
    renderOrderCell(1)
    expect(screen.getByText('safetyDefect.badge')).toBeInTheDocument()
  })

  it('shows only the order number without one', () => {
    renderOrderCell(0)
    expect(screen.queryByText('safetyDefect.badge')).not.toBeInTheDocument()
  })
})

describe('useWorkshopOrderListColumns key tag (AUT-4041)', () => {
  function renderOrderCell(keyTag: string | null) {
    const { result } = renderHook(() => useWorkshopOrderListColumns(t, t as unknown as never, null))
    const column = result.current.find((c) => 'accessorKey' in c && c.accessorKey === 'orderNo')
    const cell = column?.cell as (context: unknown) => React.ReactNode
    return render(<>{cell({ row: { original: { orderNo: 'WO-1', keyTag } } })}</>)
  }

  it('shows the key tag beside the order number', () => {
    renderOrderCell('12')
    expect(screen.getByText('orders.list.keyTag')).toBeInTheDocument()
  })

  it('shows only the order number without one', () => {
    const { container } = renderOrderCell(null)
    expect(container).toHaveTextContent(/^WO-1$/)
  })
})

describe('useWorkshopOrderListColumns phone card (AUT-4033)', () => {
  it.each([
    [true, 'W-1AB · 2020 Skoda Octavia'],
    [false, 'W-1AB'],
  ])('on a phone (%s) the plate line reads "%s"', (isMobile, line) => {
    phone.isMobile = isMobile
    const { result } = renderHook(() => useWorkshopOrderListColumns(t, t as unknown as never, null))
    const column = result.current.find((c) => 'accessorKey' in c && c.accessorKey === 'plate')
    const cell = column?.cell as (context: unknown) => React.ReactNode
    const { container } = render(<>{cell({ row: { original: { plate: 'W-1AB', vehicle: '2020 Skoda Octavia' } } })}</>)
    expect(container.textContent).toBe(line)
    phone.isMobile = false
  })
})

describe('useWorkshopOrderListColumns sort and mechanic filter (AUT-4025)', () => {
  const columnsFor = (names: ReadonlyMap<string, string> | null) =>
    renderHook(() => useWorkshopOrderListColumns(t, t as unknown as never, names)).result.current
  const columnOf = (names: ReadonlyMap<string, string> | null, key: string) =>
    columnsFor(names).find((c) => ('accessorKey' in c ? c.accessorKey : c.id) === key)

  it.each(['plate', 'scheduledStartAt', 'mechanicId'])('offers the %s column for sorting', (key) => {
    expect(columnOf(new Map(), key)?.enableSorting).not.toBe(false)
  })

  it('offers every mechanic by name and then "without mechanic" as filter', () => {
    const meta = columnOf(new Map([['m2', 'Lukas'], ['m1', 'Anna']]), 'mechanicId')?.meta as {
      filter: { options: { value: string; label: string }[] }
    }
    expect(meta.filter.options).toEqual([
      { value: 'm1', label: 'Anna' },
      { value: 'm2', label: 'Lukas' },
      { value: 'none', label: 'orders.list.noMechanic' },
    ])
  })

  it('has no mechanic filter for a user who may not read the board', () => {
    expect(columnOf(null, 'mechanicId')).toBeUndefined()
  })
})

describe('useWorkshopOrderListColumns service advisor (AUT-4906)', () => {
  const options = [{ value: 'me', label: 'Mine' }]
  const advisorColumn = () => {
    const { result } = renderHook(() => useWorkshopOrderListColumns(t, t as unknown as never, null, options))
    return result.current.find((column) => column.id === 'serviceAdvisorId')
  }

  it('is hidden at first, not sortable, and offers its filter', () => {
    expect(advisorColumn()).toMatchObject({
      enableSorting: false,
      meta: { defaultHidden: true, filter: { type: 'faceted', options } },
    })
  })

  it('shows the name of the row', () => {
    const cell = advisorColumn()?.cell as (context: unknown) => React.ReactNode
    const { container } = render(<>{cell({ row: { original: { serviceAdvisorId: 'e1', serviceAdvisorName: 'Eva', serviceAdvisorActive: true } } })}</>)
    expect(container).toHaveTextContent('Eva')
  })
})
