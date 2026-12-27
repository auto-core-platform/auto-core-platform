import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { Customer } from '@/api/types'
import type { useInvoiceEditor } from '@/hooks/useInvoiceEditor'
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

const inDays = (days: number) => {
  const date = new Date()
  date.setDate(date.getDate() + days)
  return date
}

const editorWith = (overrides: Partial<Editor> = {}) =>
  ({
    customer: null,
    setCustomer: vi.fn(),
    dueDate: inDays(14),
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

  it('states that the invoice date is set on issue instead of offering a date field', () => {
    render(<InvoiceDraftParties editor={editorWith()} />)

    expect(screen.getByTestId('invoice-draft-date')).toHaveTextContent(deSales.invoices.draft.setOnIssue)
    expect(screen.queryByLabelText(deSales.invoices.draft.invoiceDate)).not.toBeInTheDocument()
  })

  it('passes a due date change and a cleared due date to the editor without an error', () => {
    const editor = editorWith({ dueDate: null })
    render(<InvoiceDraftParties editor={editor} />)
    const field = screen.getByLabelText(deSales.invoices.draft.dueDate)

    fireEvent.change(field, { target: { value: '20.10.2099' } })
    fireEvent.change(field, { target: { value: '' } })

    expect(editor.setDueDate).toHaveBeenCalledWith(new Date(2099, 9, 20))
    expect(editor.setDueDate).toHaveBeenLastCalledWith(null)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('shows a field error for a due date before today', () => {
    render(<InvoiceDraftParties editor={editorWith({ dueDate: inDays(-1) })} />)

    expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoices.draft.dueBeforeInvoiceDate)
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

  it('AUT-3328: refuses an impossible year at each date field', () => {
    render(<InvoiceDraftParties editor={editorWith({ dueDate: new Date(2126, 11, 1), supplyDate: new Date(1926, 0, 1) })} />)

    expect(screen.getAllByRole('alert').map((alert) => alert.textContent)).toEqual([
      deSales.invoices.draft.dateNotes.outOfRange,
      deSales.invoices.draft.dateNotes.outOfRange,
    ])
  })

  it('AUT-3328: hints at unusual dates without refusing them', () => {
    render(<InvoiceDraftParties editor={editorWith({ dueDate: inDays(200), supplyDate: inDays(3) })} />)

    expect(screen.getByText(deSales.invoices.draft.dateNotes.dueFar)).toBeInTheDocument()
    expect(screen.getByText(deSales.invoices.draft.dateNotes.supplyFuture)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
