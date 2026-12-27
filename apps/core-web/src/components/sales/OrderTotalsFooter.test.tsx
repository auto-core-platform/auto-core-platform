import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { summarizeTax } from '@/pages/sales-orders/sales-order-tax'
import { deSales } from '@/test/de-sales'
import { OrderTotalsFooter } from './OrderTotalsFooter'

const totals = deSales.orders.totals

describe('OrderTotalsFooter (AUT-4719)', () => {
  afterEach(cleanup)

  it.each([
    ['a new order', false, totals.grossPending],
    ['a stored order', true, totals.grossPendingLine],
  ])('WHEN a line of %s has no VAT rate yet THEN it says what is missing', (_name, stored, reason) => {
    render(<OrderTotalsFooter stored={stored} summary={summarizeTax([{ net: 10, rate: 20 }, { net: 5, rate: undefined }])} />)

    expect(screen.getByTestId('order-total-gross')).toHaveTextContent('–')
    expect(screen.getByTestId('order-total-gross-reason')).toHaveTextContent(reason)
  })

  it('WHEN every line has a rate THEN gross stands without a reason', () => {
    render(<OrderTotalsFooter stored summary={summarizeTax([{ net: 10, rate: 20 }])} />)

    expect(screen.queryByTestId('order-total-gross-reason')).not.toBeInTheDocument()
  })
})
