import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Customer } from '@/api/types'
import { useInvalidDateFields } from '@/hooks/useInvalidDateFields'
import type { useInvoiceEditor } from '@/hooks/useInvoiceEditor'
import { deSales } from '@/test/de-sales'
import { DRAFT_DATE_FIELDS } from './invoice-draft-date-fields'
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

/** Holds the dates and the unreadable-field state the way the edit page does. */
function DraftHarness({ dueDate: stored = null }: { dueDate?: Date | null }) {
  const [dueDate, setDueDate] = useState<Date | null>(stored)
  const [supplyDate, setSupplyDate] = useState<Date | null>(null)
  const [supplyDateTo, setSupplyDateTo] = useState<Date | null>(null)
  const dates = useInvalidDateFields(DRAFT_DATE_FIELDS)
  return (
    <>
      <InvoiceDraftParties
        editor={editorWith({ dueDate, setDueDate, supplyDate, setSupplyDate, supplyDateTo, setSupplyDateTo })}
        dates={dates}
      />
      <output data-testid="has-unreadable-date">{String(dates.hasInvalid)}</output>
    </>
  )
}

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

  const orderedBy = { id: 'cust-9', type: 'PRIVATE' as const, first_name: 'Andrea', last_name: 'Steiner' }

  it('WHEN someone else is billed THEN the draft names who ordered (AUT-3337)', () => {
    render(<InvoiceDraftParties editor={editorWith({ customer })} orderedBy={orderedBy} />)

    expect(screen.getByTestId('invoice-draft-ordered-by')).toHaveTextContent(
      deSales.invoices.draft.billedFor.replace('{{name}}', 'Andrea Steiner'),
    )
  })

  it('WHEN the ordering customer is billed THEN there is no extra line (AUT-3337)', () => {
    render(<InvoiceDraftParties editor={editorWith({ customer })} orderedBy={{ ...orderedBy, id: 'cust-1' }} />)

    expect(screen.queryByTestId('invoice-draft-ordered-by')).not.toBeInTheDocument()
  })

  it.each(['01.12.2126', '01.12.0026'])('AUT-3328: refuses %s typed into a date field with the year reason', (text) => {
    render(<DraftHarness />)

    for (const label of [deSales.invoices.draft.dueDate, deSales.invoices.draft.supplyDate, deSales.invoices.draft.supplyDateTo]) {
      const field = screen.getByLabelText(label)
      fireEvent.change(field, { target: { value: text } })
      fireEvent.blur(field)

      expect(field).toHaveValue(text)
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveAccessibleDescription(deSales.invoices.draft.dateNotes.outOfRange)
    }
    // Readable dates: the page blocks them with the year reason, not as unreadable text.
    expect(screen.getByTestId('has-unreadable-date')).toHaveTextContent('false')
  })

  it('AUT-3328: names a stored impossible year as soon as the draft opens', () => {
    render(<DraftHarness dueDate={new Date(2126, 11, 1)} />)

    expect(screen.getByLabelText(deSales.invoices.draft.dueDate)).toHaveValue('01.12.2126')
    expect(screen.getByRole('alert')).toHaveTextContent(deSales.invoices.draft.dateNotes.outOfRange)
  })

  it('AUT-3328: hints at unusual dates without refusing them', () => {
    render(<InvoiceDraftParties editor={editorWith({ dueDate: inDays(200), supplyDate: inDays(3) })} />)

    expect(screen.getByText(deSales.invoices.draft.dateNotes.dueFar)).toBeInTheDocument()
    expect(screen.getByText(deSales.invoices.draft.dateNotes.supplyFuture)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
