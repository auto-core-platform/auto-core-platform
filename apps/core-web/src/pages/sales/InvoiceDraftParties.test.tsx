import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Customer } from '@/api/types'
import { useInvoiceEditor } from '@/hooks/useInvoiceEditor'
import { deSales } from '@/test/de-sales'
import { InvoiceDraftParties } from './InvoiceDraftParties'

vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: () => null,
}))

type Editor = ReturnType<typeof useInvoiceEditor>

const customer = {
  id: 'cust-1',
  email: 'ada@example.com',
  address_street: 'Hauptstraße 1',
  address_zip: '4020',
  address_city: 'Linz',
  address_country: 'Österreich',
} as unknown as Customer

const editorWith = (overrides: Partial<Editor> = {}) =>
  ({
    customer: null,
    setCustomer: vi.fn(),
    date: new Date(2026, 8, 21),
    setDate: vi.fn(),
    dueDate: new Date(2026, 9, 5),
    setDueDate: vi.fn(),
    supplyDate: new Date(2026, 8, 19),
    setSupplyDate: vi.fn(),
    supplyDateTo: null,
    setSupplyDateTo: vi.fn(),
    ...overrides,
  }) as unknown as Editor

describe('InvoiceDraftParties', () => {
  it('shows the customer address and email once a customer is picked', () => {
    render(<InvoiceDraftParties editor={editorWith({ customer })} />)

    expect(screen.getByText('Hauptstraße 1')).toBeInTheDocument()
    expect(screen.getByText('4020 Linz')).toBeInTheDocument()
    expect(screen.getByText('Österreich')).toBeInTheDocument()
    expect(screen.getByText('E-Mail: ada@example.com')).toBeInTheDocument()
  })

  it('falls back to a placeholder when the customer has no street', () => {
    const withoutStreet = { ...customer, address_street: null } as unknown as Customer
    render(<InvoiceDraftParties editor={editorWith({ customer: withoutStreet })} />)

    expect(screen.getByText(deSales.invoices.draft.noStreet)).toBeInTheDocument()
  })

  it('shows no address block without a customer', () => {
    render(<InvoiceDraftParties editor={editorWith()} />)

    expect(screen.queryByText('E-Mail: ada@example.com')).not.toBeInTheDocument()
  })

  it('shows the invoice and due dates and passes changes to the editor', () => {
    const editor = editorWith()
    render(<InvoiceDraftParties editor={editor} />)

    fireEvent.change(screen.getByDisplayValue('21.09.2026'), { target: { value: '25.09.2026' } })
    fireEvent.change(screen.getByDisplayValue('05.10.2026'), { target: { value: '20.10.2026' } })

    expect(editor.setDate).toHaveBeenCalledWith(new Date(2026, 8, 25))
    expect(editor.setDueDate).toHaveBeenCalledWith(new Date(2026, 9, 20))
    expect(screen.queryByText(deSales.invoices.draft.dateRequired)).not.toBeInTheDocument()
  })

  it('keeps the page alive when a date is cleared and reports it to the editor', () => {
    const editor = editorWith()
    render(<InvoiceDraftParties editor={editor} />)

    fireEvent.change(screen.getByDisplayValue('21.09.2026'), { target: { value: '' } })
    fireEvent.change(screen.getByDisplayValue('05.10.2026'), { target: { value: '' } })

    expect(editor.setDate).toHaveBeenCalledWith(null)
    expect(editor.setDueDate).toHaveBeenCalledWith(null)
  })

  it('shows a field error for an empty date', () => {
    render(<InvoiceDraftParties editor={editorWith({ dueDate: null })} />)

    expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoices.draft.dateRequired)
  })

  it('shows the supply date and passes a change to the editor', () => {
    const editor = editorWith()
    render(<InvoiceDraftParties editor={editor} />)

    const field = screen.getByLabelText(deSales.invoices.draft.supplyDate)
    expect(field).toHaveValue('19.09.2026')
    fireEvent.change(field, { target: { value: '18.09.2026' } })

    expect(editor.setSupplyDate).toHaveBeenCalledWith(new Date(2026, 8, 18))
  })

  it('lets the optional supply end stay empty without an error', () => {
    render(<InvoiceDraftParties editor={editorWith({ supplyDate: null })} />)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a range error when the supply end is before the supply date', () => {
    render(<InvoiceDraftParties editor={editorWith({ supplyDateTo: new Date(2026, 8, 1) })} />)

    expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoices.draft.supplyRangeInvalid)
  })
})

describe('InvoiceDraftParties unreadable due date (AUT-3256)', () => {
  function Harness() {
    const editor = useInvoiceEditor()
    return <InvoiceDraftParties editor={editor} />
  }

  it('keeps the typed text when the invoice date changes afterwards', () => {
    render(<Harness />)
    const [invoiceDate, dueDate] = Array.from(document.querySelectorAll<HTMLInputElement>('input[data-date-field]'))

    fireEvent.change(dueDate, { target: { value: '31.11.2026' } })
    fireEvent.blur(dueDate)
    fireEvent.change(invoiceDate, { target: { value: '02.01.2026' } })

    expect(dueDate).toHaveValue('31.11.2026')
    expect(dueDate).toHaveAttribute('aria-invalid', 'true')
  })
})
