import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as creditApi from '@/api/vendor-credit-notes'
import type { PurchaseInvoice } from '@/api/types'
import { MissingGoodsMark } from '@/pages/purchase-bills/MissingGoodsMark'
import { registerGermanUiForTests } from '@/test/german-ui'
import de from '../../../../../locales/de/finance.json'
import { PayablesExpectedCredits } from './ExpectedSupplierCredits'

registerGermanUiForTests()

vi.mock('@/api/vendor-credit-notes')

const show = (result: unknown) => {
  vi.mocked(creditApi.useExpectedSupplierCredits).mockReturnValue(result as never)
  return render(
    <MemoryRouter>
      <PayablesExpectedCredits vendorId={undefined} />
    </MemoryRouter>,
  )
}

describe('expected supplier credits (AUT-4594)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('WHEN a complaint is open THEN the expected credit is listed with a link to its bill', () => {
    show({
      data: [{ purchase_invoice_id: 'bill-1', purchase_invoice_number: 'ER-7', vendor_id: 'v', vendor_name: 'Teile AG', open_amount: '48.00' }],
    })

    expect(screen.getByRole('heading', { name: de.vendorCredit.expectedTitle })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Teile AG · ER-7' })).toHaveAttribute('href', '/purchase-bills/bill-1')
    expect(screen.getByTestId('expected-credits')).toHaveTextContent('48,00')
  })

  it('WHEN no credit is expected THEN nothing shows', () => {
    const { container } = show({ data: [] })
    expect(container).toBeEmptyDOMElement()
  })

  it('WHEN loading fails THEN the error is announced', () => {
    show({ error: new Error('offline') })
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  it('WHEN goods of a bill are missing THEN the list marks it, otherwise not', () => {
    const bill = (missing: boolean) => ({ has_missing_goods: missing }) as PurchaseInvoice
    const { rerender } = render(<MissingGoodsMark bill={bill(true)} />)
    expect(screen.getByTestId('missing-goods-mark')).toHaveTextContent(de.purchaseBills.differences.missingMark)

    rerender(<MissingGoodsMark bill={bill(false)} />)
    expect(screen.queryByTestId('missing-goods-mark')).not.toBeInTheDocument()
  })
})
