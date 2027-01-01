import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { WorkshopOrderFilterMarks } from './WorkshopOrderFilterMarks'
import { WORKSHOP_ORDER_EXACT_FILTER_MAP } from '@/api/workshop-order-filters'
import { buildDataTableUrl } from '@/api/data-table-query'
import { deWorkshop } from '@/test/de-workshop'

const list = deWorkshop.orders.list
const filters = [{ field: 'mechanicId', value: 'm1,none' }]
const advisorFilters = [{ field: 'serviceAdvisorId', value: 'me,none,e1' }]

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

describe('service advisor filter mark (AUT-4906)', () => {
  it.each([
    [new Map([['e1', 'Eva']]), 'Serviceberater: Meine, Ohne Berater, Eva'],
    [undefined, 'Serviceberater: Meine, Ohne Berater, ausgewählt'],
  ])('names the choice and never shows a raw id', (advisorNames, text) => {
    render(<WorkshopOrderFilterMarks filters={advisorFilters} onRemove={vi.fn()} advisorNames={advisorNames} />)
    expect(screen.getByTestId('workshop-order-filter-mark-serviceAdvisorId')).toHaveTextContent(text)
  })

  it('sends the address filter to the API as serviceAdvisorIds', () => {
    const url = buildDataTableUrl('/api/workshop/orders', { page: 1, pageSize: 10, filters: advisorFilters }, {
      exactFilterMap: WORKSHOP_ORDER_EXACT_FILTER_MAP,
    })
    expect(new URL(url, 'http://localhost').searchParams.get('serviceAdvisorIds')).toBe('me,none,e1')
  })
})
