import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { Invoice } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { InvoiceDraftTotals } from './InvoiceDraftTotals'

vi.mock('@/components/tax-case/tax-free-totals', () => ({
  useTaxFreeTotals: (_invoice: unknown, amounts: { tax: number; gross: number }) => amounts,
}))

const copy = deSales.invoiceEditor
const totals = { subtotal: 100, discountTotal: 10, net: 90, taxTotal: 18, total: 108 }

function renderTotals(invoice: Partial<Invoice> = {}, value: number | string = 10) {
  const onChange = vi.fn()
  render(
    <InvoiceDraftTotals
      invoice={invoice as Invoice}
      totals={totals}
      globalDiscount={{ type: 'PERCENTAGE', value }}
      discountBase={100}
      onGlobalDiscountChange={onChange}
    />,
  )
  return onChange
}

describe('InvoiceDraftTotals invoice discount (AUT-3341)', () => {
  afterEach(cleanup)

  it('shows the amount taken off and reports a changed or removed discount', () => {
    const onChange = renderTotals()
    expect(screen.getByTestId('invoice-discount-amount')).toHaveTextContent('10,00')
    const field = screen.getByLabelText(copy.globalDiscount.label, { selector: 'input' })
    fireEvent.change(field, { target: { value: '5' } })
    expect(onChange).toHaveBeenLastCalledWith({ type: 'PERCENTAGE', value: 5 })
    fireEvent.change(field, { target: { value: '' } })
    expect(onChange).toHaveBeenLastCalledWith({ type: 'PERCENTAGE', value: '' })
  })

  it('refuses more than 100 % at the field', () => {
    renderTotals({}, 101)
    expect(screen.getByRole('alert')).toHaveTextContent(copy.discountErrors.percent)
  })

  it('offers no discount on a margin-scheme invoice', () => {
    renderTotals({ tax_mode: 'MARGIN_SCHEME' })
    expect(screen.queryByLabelText(copy.globalDiscount.typeAria)).not.toBeInTheDocument()
  })
})
