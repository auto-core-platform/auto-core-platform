import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { OnOrderLinks } from './OnOrderLinks'

registerGermanUiForTests()

const renderLinks = (item: Parameters<typeof OnOrderLinks>[0]['item']) =>
  render(
    <MemoryRouter>
      <OnOrderLinks item={item} />
    </MemoryRouter>,
  )

describe('OnOrderLinks', () => {
  it('shows the total and one link per open order and shipped transfer', () => {
    renderLinks({
      quantity_on_order: 6,
      on_order_sources: [
        { kind: 'PURCHASE_ORDER', id: 'po-1', number: 'PO-2026-0002', quantity: 4, partner_name: 'Mahle' },
        { kind: 'STOCK_TRANSFER', id: 'tr-1', number: 'TR-2026-0003', quantity: 2, partner_name: 'Wien' },
      ],
    })

    expect(screen.getByText('6 Stk.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Bestellung PO-2026-0002/ })).toHaveAttribute('href', '/purchase-orders/po-1')
    expect(screen.getByRole('link', { name: /Umlagerung TR-2026-0003/ })).toHaveAttribute('href', '/stock-transfers/tr-1')
  })

  it('renders nothing when nothing is on order or the API sent no value', () => {
    const { container, rerender } = renderLinks({ quantity_on_order: 0, on_order_sources: [] })
    expect(container).toBeEmptyDOMElement()
    rerender(
      <MemoryRouter>
        <OnOrderLinks item={{}} />
      </MemoryRouter>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})
