import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { WorkshopOrderFilterMarks } from './WorkshopOrderFilterMarks'
import { WORKSHOP_ORDER_EXACT_FILTER_MAP } from '@/api/workshop-order-filters'
import { buildDataTableUrl } from '@/api/data-table-query'
import { deWorkshop } from '@/test/de-workshop'

const list = deWorkshop.orders.list
const filters = [{ field: 'mechanicId', value: 'm1,none' }]

describe('mechanic filter mark (AUT-4025)', () => {
  it('names the filtered mechanics and "without mechanic", and removes the filter', () => {
    const onRemove = vi.fn()
    render(<WorkshopOrderFilterMarks filters={filters} onRemove={onRemove} mechanicNames={new Map([['m1', 'Anna']])} />)

    const mark = screen.getByTestId('workshop-order-filter-mark-mechanicId')
    expect(mark).toHaveTextContent(list.filterMarks.mechanic.replace('{{value}}', `Anna, ${list.noMechanic}`))
    fireEvent.click(mark)
    expect(onRemove).toHaveBeenCalledWith('mechanicId')
  })

  it('never shows a raw id when the names are unknown', () => {
    render(<WorkshopOrderFilterMarks filters={filters} onRemove={vi.fn()} mechanicNames={null} />)

    expect(screen.getByTestId('workshop-order-filter-mark-mechanicId')).toHaveTextContent(
      list.filterMarks.mechanic.replace('{{value}}', `${list.filterMarks.oneMechanic}, ${list.noMechanic}`),
    )
  })

  it('sends the address filter to the API as mechanicIds', () => {
    const url = buildDataTableUrl('/api/workshop/orders', { page: 1, pageSize: 10, filters }, {
      exactFilterMap: WORKSHOP_ORDER_EXACT_FILTER_MAP,
    })

    expect(new URL(url, 'http://localhost').searchParams.get('mechanicIds')).toBe('m1,none')
  })
})
