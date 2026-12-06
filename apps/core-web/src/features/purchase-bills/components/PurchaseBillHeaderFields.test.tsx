import { render, screen, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import { PurchaseBillHeaderFields } from './PurchaseBillHeaderFields'
import { useDuplicateBillNumber } from '@/api/usePurchaseBillDuplicate'
import type { PurchaseBillFormModel } from '../form-model'

registerGermanUiForTests()

vi.mock('@/api/usePurchaseBillDuplicate')
vi.mock('@/components/purchase-invoices/VendorCombobox', () => ({
  VendorCombobox: () => <div />,
}))

const useDuplicate = vi.mocked(useDuplicateBillNumber)

function renderFields() {
  const form = {
    vendorId: 'vendor-1',
    vendorInvoiceNumber: 'UIA-ER-03',
    setVendorInvoiceNumber: vi.fn(),
    invoiceDate: '2026-03-29',
    setInvoiceDate: vi.fn(),
    dueDate: '2026-04-28',
    setDueDate: vi.fn(),
    handleVendorChange: vi.fn(),
    queueSave: vi.fn(),
    initialData: { id: 'bill-1' },
  } as unknown as PurchaseBillFormModel
  render(
    <MemoryRouter>
      <PurchaseBillHeaderFields form={form} />
    </MemoryRouter>,
  )
}

describe('PurchaseBillHeaderFields duplicate hint (AUT-1524)', () => {
  beforeEach(() => {
    useDuplicate.mockReturnValue({ data: null } as ReturnType<typeof useDuplicateBillNumber>)
  })

  it('shows no hint while the number is unique', () => {
    renderFields()
    fireEvent.blur(screen.getByLabelText('Lieferanten-Rechnungsnr.'))
    expect(screen.queryByTestId('vendor-bill-duplicate-hint')).toBeNull()
  })

  it('checks the number on blur and links to the existing bill', () => {
    useDuplicate.mockReturnValue({
      data: { id: 'bill-9', vendorInvoiceNumber: 'UIA-ER-03' },
    } as ReturnType<typeof useDuplicateBillNumber>)
    renderFields()
    fireEvent.blur(screen.getByLabelText('Lieferanten-Rechnungsnr.'))
    expect(useDuplicate).toHaveBeenLastCalledWith('vendor-1', 'UIA-ER-03', 'bill-1')
    expect(screen.getByTestId('vendor-bill-duplicate-hint')).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('href')).toBe('/purchase-bills/bill-9')
  })

  it('does not check before the field was left', () => {
    renderFields()
    expect(useDuplicate).toHaveBeenLastCalledWith('vendor-1', '', 'bill-1')
  })
})
