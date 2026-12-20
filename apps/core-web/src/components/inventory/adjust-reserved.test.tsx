import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { AdjustReservedInfo, blockingOrdersOf } from './adjust-reserved'

const body = (extra: Record<string, unknown>) => ({ response: { data: { code: 'STOCK_ADJUST_BELOW_RESERVED', ...extra } } })

describe('blockingOrdersOf', () => {
  it('pairs several order numbers with their ids', () => {
    expect(blockingOrdersOf(body({ orderNumbers: 'WO-1, WO-2', orderIds: 'a,b' }))).toEqual([
      { id: 'a', number: 'WO-1' },
      { id: 'b', number: 'WO-2' },
    ])
  })

  it('returns nothing when no order is named', () => {
    expect(blockingOrdersOf(body({ orderNumbers: '', orderIds: '' }))).toEqual([])
  })

  it('drops ids without a matching number', () => {
    expect(blockingOrdersOf(body({ orderNumbers: 'WO-1', orderIds: 'a,b' }))).toEqual([{ id: 'a', number: 'WO-1' }])
  })

  it('ignores other error codes', () => {
    expect(blockingOrdersOf({ response: { data: { code: 'OTHER', orderNumbers: 'WO-1', orderIds: 'a' } } })).toEqual([])
  })
})

describe('AdjustReservedInfo', () => {
  it('renders nothing when nothing is reserved', () => {
    const { container } = render(
      <MemoryRouter>
        <AdjustReservedInfo reserved={0} orders={[]} />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the reserved quantity and links each order', () => {
    render(
      <MemoryRouter>
        <AdjustReservedInfo reserved={2} orders={[{ id: 'wo-1', number: 'WO-1001' }]} />
      </MemoryRouter>,
    )
    expect(screen.getByTestId('adjust-reserved-stock')).toHaveTextContent('2')
    expect(screen.getByRole('link', { name: 'WO-1001' })).toHaveAttribute('href', '/workshop/orders/wo-1')
  })
})
