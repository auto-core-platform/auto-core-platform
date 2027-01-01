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

function renderFields(
  dates: { invoiceDate?: string; dueDate?: string } = {},
  requiredErrors: Record<string, string> = {},
) {
  const setDueDate = vi.fn()
  const form = {
    requiredErrors,
    invalidDates: { report: { invoiceDate: vi.fn(), dueDate: vi.fn(), postingDate: vi.fn() }, invalid: {}, hasInvalid: false },
    posting: { choice: null, setChoice: vi.fn(), lock: { lockDay: null, lockedUntil: null, closingUntil: null } },
    vendorId: 'vendor-1',
    vendorInvoiceNumber: 'UIA-ER-03',
    setVendorInvoiceNumber: vi.fn(),
    invoiceDate: dates.invoiceDate ?? '2026-03-29',
    setInvoiceDate: vi.fn(),
    dueDate: dates.dueDate ?? '2026-04-28',
    setDueDate,
    applyVendorChange: vi.fn(),
    lines: [],
    documentTotal: '',
    queueSave: vi.fn(),
    initialData: { id: 'bill-1' },
  } as unknown as PurchaseBillFormModel
  render(
    <MemoryRouter>
      <PurchaseBillHeaderFields form={form} />
    </MemoryRouter>,
  )
  return { setDueDate }
}

describe('PurchaseBillHeaderFields duplicate hint (AUT-1524)', () => {
  beforeEach(() => {
    useDuplicate.mockReturnValue({ data: undefined } as ReturnType<typeof useDuplicateBillNumber>)
  })

  it('shows no hint while the number is unique', () => {
    renderFields()
    fireEvent.blur(screen.getByLabelText('Lieferanten-Rechnungsnr.'))
    expect(screen.queryByTestId('vendor-bill-duplicate-hint')).toBeNull()
  })

  it('checks the number on blur and links to the existing bill', () => {
    useDuplicate.mockReturnValue({
      data: { duplicate: { id: 'bill-9', vendorInvoiceNumber: 'UIA-ER-03' }, similar: null },
    } as ReturnType<typeof useDuplicateBillNumber>)
    renderFields()
    fireEvent.blur(screen.getByLabelText('Lieferanten-Rechnungsnr.'))
    expect(useDuplicate).toHaveBeenLastCalledWith(
      expect.objectContaining({ vendorId: 'vendor-1', vendorInvoiceNumber: 'UIA-ER-03', excludeId: 'bill-1' }),
    )
    expect(screen.getByTestId('vendor-bill-duplicate-hint')).toBeTruthy()
    expect(screen.getByRole('link').getAttribute('href')).toBe('/purchase-bills/bill-9')
  })

  it('shows date, amount and a new-tab link for a similar bill without marking the field invalid (AUT-3253)', () => {
    useDuplicate.mockReturnValue({
      data: {
        duplicate: null,
        similar: { id: 'bill-8', vendorInvoiceNumber: 'RE-2026/001', invoiceDate: '2026-03-02T00:00:00.000Z', totalAmount: 120 },
      },
    } as ReturnType<typeof useDuplicateBillNumber>)
    renderFields()

    const hint = screen.getByTestId('vendor-bill-similar-hint')
    expect(hint).toHaveTextContent(/RE-2026\/001 vom 02\.03\.2026, .*120,00/)
    expect(screen.getByRole('link').getAttribute('href')).toBe('/purchase-bills/bill-8')
    expect(screen.getByRole('link').getAttribute('target')).toBe('_blank')
    expect(screen.getByLabelText(/Lieferanten-Rechnungsnr/)).not.toHaveAttribute('aria-invalid')
  })

  it('does not check before the field was left', () => {
    renderFields()
    expect(useDuplicate).toHaveBeenLastCalledWith(expect.objectContaining({ vendorInvoiceNumber: '' }))
  })
})

describe('PurchaseBillHeaderFields due date hint (AUT-1542)', () => {
  beforeEach(() => {
    useDuplicate.mockReturnValue({ data: undefined } as ReturnType<typeof useDuplicateBillNumber>)
  })

  it('flags a due date before the bill date at the field', () => {
    renderFields({ invoiceDate: '2026-12-06', dueDate: '2025-01-01' })
    expect(screen.getByTestId('due-before-invoice-hint').textContent).toBe(
      'Fälligkeit liegt vor dem Rechnungsdatum',
    )
    expect(screen.getByLabelText('Fällig am').getAttribute('aria-invalid')).toBe('true')
  })

  it('shows no hint for a valid due date', () => {
    renderFields()
    expect(screen.queryByTestId('due-before-invoice-hint')).toBeNull()
  })
})

describe('PurchaseBillHeaderFields required fields (AUT-1546)', () => {
  beforeEach(() => {
    useDuplicate.mockReturnValue({ data: undefined } as ReturnType<typeof useDuplicateBillNumber>)
  })

  it('marks the number field and shows its error at the field', () => {
    renderFields({}, { number: 'purchaseBills.form.vendorInvoiceNumberRequired' })
    const input = screen.getByLabelText(/Lieferanten-Rechnungsnr/)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('alert')).toHaveTextContent('Lieferanten-Rechnungsnummer ist erforderlich')
  })

  it('shows no error before a submit attempt', () => {
    renderFields()
    expect(screen.getByLabelText(/Lieferanten-Rechnungsnr/)).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('PurchaseBillHeaderFields unreadable due date (AUT-3256)', () => {
  beforeEach(() => {
    useDuplicate.mockReturnValue({ data: undefined } as ReturnType<typeof useDuplicateBillNumber>)
  })

  it('holds the calculated due date as typed, so a new bill date does not replace the text', () => {
    const { setDueDate } = renderFields()

    fireEvent.change(screen.getByLabelText('Fällig am'), { target: { value: '31.11.2026' } })

    expect(setDueDate).toHaveBeenCalledWith('2026-04-28')
  })
})
