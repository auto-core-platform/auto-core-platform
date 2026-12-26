import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { invoiceBlockOf } from '../order-block'
import { deWorkshop } from '@/test/de-workshop'
import { OrderBlockNotice } from './OrderBlockNotice'

const customer = { id: 'c-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' }
const payer = { id: 'c-2', type: 'COMPANY', company_name: 'Leasing Beispiel GmbH' }
const blocked = { block_level: 'ALL', block_reason: 'Offene Rechnungen' }

const order = (overrides: Record<string, unknown>) =>
  ({ id: 'wo-1', customer, bill_to_customer: payer, ...overrides }) as never

describe('block of a party during the work (AUT-4624)', () => {
  afterEach(cleanup)

  it('names the blocked payer and the reason', () => {
    render(<OrderBlockNotice order={order({ bill_to_customer: { ...payer, ...blocked } })} />)

    expect(screen.getByRole('alert')).toHaveTextContent(
      deWorkshop.orderBlock.payer.replace('{{name}}', 'Leasing Beispiel GmbH'),
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Offene Rechnungen')
    expect(screen.queryByText(deWorkshop.orderBlock.exception)).not.toBeInTheDocument()
  })

  it('names both blocked parties and marks the one with an exception', () => {
    render(
      <OrderBlockNotice
        order={order({
          customer: { ...customer, ...blocked },
          bill_to_customer: { ...payer, ...blocked },
          block_exception_customer_ids: ['c-2'],
        })}
      />,
    )

    expect(screen.getByRole('alert')).toHaveTextContent(
      deWorkshop.orderBlock.customer.replace('{{name}}', 'Max Muster'),
    )
    expect(screen.getAllByText(deWorkshop.orderBlock.exception)).toHaveLength(1)
  })

  it('shows nothing without a block', () => {
    const { container } = render(<OrderBlockNotice order={order({})} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('asks for no invoice override once the order has an exception for the customer', () => {
    const blockedCustomer = { ...customer, ...blocked }

    expect(invoiceBlockOf(order({ customer: blockedCustomer })).blockLevel).toBe('ALL')
    expect(invoiceBlockOf(order({ customer: blockedCustomer, block_exception_customer_ids: ['c-1'] }))).toEqual({})
  })
})
