import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import { WorkshopOrderCardOverlay } from './WorkshopOrderCard'
import { BadgesWithConcern, WarrantyMark } from './WorkshopOrderSummary'
import type { BoardOrder } from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'

const order = (over: Partial<BoardOrder>) => ({ id: 'o1', tasks: [], ...over }) as BoardOrder
const prepOrder = order({
  orderNumber: 'WO-1',
  status: 'INTAKE',
  purpose: 'STOCK_PREP',
  customer: null,
  partsStatus: 'NO_PARTS',
  vehicle: { id: 'v1', make: 'Opel', model: 'Astra', year: 2019, plate: 'W-1' },
})
const renderCard = () =>
  render(
    <MemoryRouter>
      <WorkshopOrderCardOverlay order={prepOrder} />
    </MemoryRouter>,
  )
const renderConcern = (over: Partial<BoardOrder>) =>
  render(
    <BadgesWithConcern order={order(over)} besideButton>
      {null}
    </BadgesWithConcern>,
  )

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('de')
})

describe('warranty and preparation marks (AUT-3741)', () => {
  it('marks a warranty case as text', () => {
    const { container } = render(<WarrantyMark order={order({ isWarranty: true })} />)
    expect(container.textContent).toBe(deWorkshop.orderCard.warrantyMark)
  })

  it('names an internal preparation instead of the dealer stock', () => {
    renderCard()
    expect(screen.getByText(deWorkshop.orderCard.stockPrepMark).tagName).toBe('P')
    expect(screen.queryByText(deWorkshop.orderCard.dealerStock)).toBeNull()
  })

  it('uses the English texts', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    const { container } = render(<WarrantyMark order={order({ isWarranty: true })} />)
    expect(container.textContent).toBe(enWorkshop.orderCard.warrantyMark)
    renderCard()
    expect(screen.getByText(enWorkshop.orderCard.stockPrepMark).tagName).toBe('P')
  })

  it('shows no warranty mark without warranty', () => {
    const { container } = render(<WarrantyMark order={order({ isWarranty: false })} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('BadgesWithConcern (AUT-3741)', () => {
  it('shows the reported concern of an order without work', () => {
    renderConcern({ reportedIssue: 'Geräusch vorne links' })
    expect(screen.getByTestId('order-card-concern-o1').textContent).toBe('Geräusch vorne links')
  })

  it.each([null, '  ', undefined])('shows nothing without a concern: %j', (reportedIssue) => {
    const { container } = renderConcern({ reportedIssue })
    expect(container.innerHTML).toBe('')
  })

  it('leaves the line to the work when the order has one', () => {
    const tasks = [{ id: 't', title: 'Ölservice' }] as BoardOrder['tasks']
    const { container } = renderConcern({ tasks, reportedIssue: 'Geräusch' })
    expect(container.innerHTML).toBe('')
  })
})
