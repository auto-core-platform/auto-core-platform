import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { OrderConcern, OrderMarks } from './WorkshopOrderSummary'
import type { BoardOrder } from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'
import enWorkshop from '../../../../../locales/en/workshop.json'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'

const order = (over: Partial<BoardOrder>) => ({ id: 'o1', tasks: [], ...over }) as BoardOrder

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('de')
})

describe('OrderMarks (AUT-3741)', () => {
  it('marks a warranty case and an internal preparation as text', () => {
    const { container } = render(<OrderMarks order={order({ isWarranty: true, purpose: 'STOCK_PREP' })} />)
    expect(container.textContent).toBe(`${deWorkshop.orderCard.warrantyMark}${deWorkshop.orderCard.stockPrepMark}`)
  })

  it('uses the English texts', async () => {
    await i18n.changeLanguage('en')
    await ensureNamespaceLoaded('workshop')
    const { container } = render(<OrderMarks order={order({ isWarranty: true, purpose: 'STOCK_PREP' })} />)
    expect(container.textContent).toBe(`${enWorkshop.orderCard.warrantyMark}${enWorkshop.orderCard.stockPrepMark}`)
  })

  it('shows nothing for a customer repair without warranty', () => {
    const { container } = render(<OrderMarks order={order({ purpose: 'CUSTOMER_REPAIR', isWarranty: false })} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('OrderConcern (AUT-3741)', () => {
  it('shows the reported concern of an order without work', () => {
    render(<OrderConcern order={order({ reportedIssue: 'Geräusch vorne links' })} />)
    expect(screen.getByTestId('order-card-concern-o1').textContent).toBe('Geräusch vorne links')
  })

  it.each([null, '  ', undefined])('shows nothing without a concern: %j', (reportedIssue) => {
    const { container } = render(<OrderConcern order={order({ reportedIssue })} />)
    expect(container.innerHTML).toBe('')
  })

  it('leaves the line to the work when the order has one', () => {
    const tasks = [{ id: 't', title: 'Ölservice' }] as BoardOrder['tasks']
    const { container } = render(<OrderConcern order={order({ tasks, reportedIssue: 'Geräusch' })} />)
    expect(container.innerHTML).toBe('')
  })
})
