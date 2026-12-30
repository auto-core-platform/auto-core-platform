import { useLayoutEffect, useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { addDays, addYears, format } from 'date-fns'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Customer, Invoice } from '@/api/types'
import { useInvalidDateFields } from '@/hooks/useInvalidDateFields'
import { useInvoiceEditor } from '@/hooks/useInvoiceEditor'
import { deSales } from '@/test/de-sales'
import { InvoiceDraftContext, type InvoiceDraftState } from './invoice-draft-context'
import { DRAFT_DATE_FIELDS } from './invoice-draft-date-fields'
import { InvoiceDraftFacts } from './InvoiceDraftFacts'

let role: 'SALES' | 'ACCOUNTING' | 'TECH'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
vi.mock('@/components/customers/use-company-country', () => ({ useCompanyCountry: () => 'AT' }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: Customer | null) => void }) => (
    <>
      <button type="button" onClick={() => onChange({ id: 'cust-2', type: 'COMPANY', company_name: 'Muster GmbH' } as Customer)}>pick</button>
      <button type="button" onClick={() => onChange(null)}>clear</button>
    </>
  ),
}))

const copy = deSales.invoices.draft
const CHANGE = copy.changeAria
const CLOSE = deSales.orders.detail.partiesClose
const customer = {
  id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com',
  address_street: 'Hauptstraße 1', address_zip: '4020', address_city: 'Linz', address_country: 'AT',
} as Customer
const today = new Date()
const shown = (date: Date) => format(date, 'dd.MM.yyyy')

interface Draft {
  customer?: Customer | null
  dueDate?: Date
  supplyDate?: Date | null
  supplyDateTo?: Date
  readOnly?: boolean
  invoice?: Partial<Invoice>
  orderNumber?: string
}

/** The facts with the real editor and date checks, as the page holds them. */
function Harness({ start }: { start: Draft }) {
  const editor = useInvoiceEditor()
  const invalidDates = useInvalidDateFields(DRAFT_DATE_FIELDS)
  const [isLoaded, setLoaded] = useState(false)
  const { hydrateFromSnapshot } = editor
  useLayoutEffect(() => {
    hydrateFromSnapshot({
      customer: start.customer === undefined ? customer : start.customer,
      dueDate: start.dueDate ?? null,
      supplyDate: start.supplyDate === undefined ? today : start.supplyDate,
      supplyDateTo: start.supplyDateTo ?? null,
      items: [],
    })
    setLoaded(true)
  }, [hydrateFromSnapshot, start])
  const draft = {
    invoice: { id: 'inv-1', status: 'DRAFT', sales_order_id: 'so-1', ...start.invoice },
    editor, autosave: { invalidDates, isLoaded }, readOnly: start.readOnly ?? false,
  } as unknown as InvoiceDraftState
  return (
    <InvoiceDraftContext value={draft}>
      <InvoiceDraftFacts orderNumber={start.orderNumber} />
      <output data-testid="has-unreadable-date">{String(invalidDates.hasInvalid)}</output>
    </InvoiceDraftContext>
  )
}

const show = (start: Draft = {}) => render(<MemoryRouter><Harness start={start} /></MemoryRouter>)
const facts = () => within(screen.getByTestId('document-facts'))
/** The value of a fact as text. */
const fact = (label: string) => facts().getByText(label).nextElementSibling?.textContent
const fields = () => screen.queryByTestId('invoice-draft-fields')
const open = () => fireEvent.click(screen.getByRole('button', { name: CHANGE }))
const closeButton = () => screen.getByRole('button', { name: CLOSE })
const type = (label: string, value: string) => {
  const field = screen.getByLabelText(label)
  fireEvent.change(field, { target: { value } })
  fireEvent.blur(field)
  return field
}

beforeEach(() => {
  role = 'SALES'
})

describe('the customer', () => {
  it.each([
    ['has an address at home', {}, 'Hauptstraße 1, 4020 Linz · ada@example.com'],
    ['lives abroad', { address_country: 'DE' }, 'Hauptstraße 1, 4020 Linz, Deutschland · ada@example.com'],
    ['has no street', { address_street: null }, `${copy.noStreet}, 4020 Linz · ada@example.com`],
    ['has no e-mail', { email: null }, 'Hauptstraße 1, 4020 Linz'],
  ])('WHEN the customer %s THEN the address stands as it goes on the invoice', (_case, overrides, contact) => {
    show({ customer: { ...customer, ...overrides } as Customer })
    expect(fact(copy.billTo)).toBe(`Ada Lovelace · ${contact}`)
  })

  it.each([
    ['SALES', '/customers/cust-1'],
    ['TECH', null],
  ] as const)('WHEN the role is %s THEN the name links to the customer only with the right to read it: %s', (asRole, href) => {
    role = asRole
    show()
    expect(screen.queryByRole('link', { name: 'Ada Lovelace' })?.getAttribute('href') ?? null).toBe(href)
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument()
  })

  it.each([
    ['someone else ordered', 'cust-9', copy.billedFor.replace('{{name}}', 'Andrea Steiner')],
    ['the same customer ordered', 'cust-1', null],
  ])('WHEN %s THEN the draft names who ordered only if it differs (AUT-3337)', (_case, id, text) => {
    show({ invoice: { sales_order: { order_number: 'SO-1', customer: { id, type: 'PRIVATE', first_name: 'Andrea', last_name: 'Steiner' } } as Invoice['sales_order'] } })
    expect(screen.queryByTestId('invoice-draft-ordered-by')?.textContent ?? null).toBe(text)
  })

  it('WHEN the draft has no customer THEN it says so, and the fields are open and stay open until one is picked', () => {
    show({ customer: null })
    expect(fact(copy.billTo)).toBe(copy.blockReason.customer)
    expect(screen.queryByText(/ada@example/)).not.toBeInTheDocument()
    expect(closeButton()).toBeDisabled()

    fireEvent.click(within(fields()!).getByRole('button', { name: 'pick' }))
    expect(fact(copy.billTo)).toContain('Muster GmbH')
    fireEvent.click(closeButton())
    expect(fields()).toBeNull()
  })

  it('WHEN the customer is taken away while the fields are open THEN they cannot be closed', () => {
    show()
    open()
    expect(closeButton()).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'clear' }))
    expect(closeButton()).toBeDisabled()
  })
})

describe('the order', () => {
  it.each([
    ['is loaded', { orderNumber: 'SO-2026-3' }, 'SO-2026-3'],
    ['still loads, but the invoice names it', { invoice: { sales_order: { order_number: 'SO-2026-3' } as Invoice['sales_order'] } }, 'SO-2026-3'],
    ['is unknown', {}, null],
    ['only carries a free invoice (AUT-3333)', { orderNumber: 'FREE-1', invoice: { sales_order: { order_number: 'FREE-1', invoice_only: true } as Invoice['sales_order'] } }, null],
  ])('WHEN the order %s THEN its link shows only if it says something', (_case, start, number) => {
    show(start)
    const link = number && screen.getByRole('link', { name: number })
    if (link) expect(link).toHaveAttribute('href', '/sales-orders/so-1')
    else expect(facts().queryByText(deSales.invoices.detail.order)).not.toBeInTheDocument()
  })
})

describe('the dates', () => {
  it('WHEN nothing was set by hand THEN the terms decide, and the invoice date is no field', () => {
    show()
    expect(fact(copy.dueDate)).toBe(copy.dueByTerms)
    expect(fact(copy.supplyDate)).toBe(shown(today))
    expect(screen.getByTestId('invoice-draft-date')).toHaveTextContent(copy.setOnIssue)
    expect(fields()).toBeNull()

    open()
    expect(screen.queryByLabelText(copy.invoiceDate)).not.toBeInTheDocument()
    expect(screen.getByLabelText(copy.dueDate)).toHaveValue('')
    expect(screen.getByLabelText(copy.supplyDate)).toHaveValue(shown(today))
  })

  it.each([
    ['a period', { supplyDate: addDays(today, -3), supplyDateTo: today }, `${shown(addDays(today, -3))} – ${shown(today)}`],
    ['no supply date', { supplyDate: null }, copy.setOnIssue],
  ])('WHEN the draft has %s THEN the fact says it', (_case, start, text) => {
    show(start)
    expect(fact(copy.supplyDate)).toBe(text)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('WHEN the dates are changed and one is cleared THEN the facts follow without an error', () => {
    show()
    open()
    const due = addDays(today, 30)
    type(copy.dueDate, shown(due))
    type(copy.supplyDate, shown(addDays(today, -1)))
    expect(fact(copy.dueDate)).toBe(shown(due))
    expect(fact(copy.supplyDate)).toBe(shown(addDays(today, -1)))
    type(copy.dueDate, '')
    expect(fact(copy.dueDate)).toBe(copy.dueByTerms)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it.each<[string, Draft, string, string]>([
    ['is due before today', { dueDate: addDays(today, -1) }, copy.dueDate, copy.dueBeforeInvoiceDate],
    ['has a supply end before its start', { supplyDateTo: addDays(today, -2) }, copy.supplyDateTo, copy.supplyRangeInvalid],
    // AUT-3328
    ['has a stored impossible year', { dueDate: addYears(today, 100) }, copy.dueDate, copy.dateNotes.outOfRange],
  ])('WHEN the draft %s THEN it opens with the fields and the error, and they cannot be closed', (_case, start, label, message) => {
    show(start)
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText(label)).toHaveAccessibleDescription(message)
    expect(closeButton()).toBeDisabled()
  })

  it.each(['01.12.2126', '01.12.0026'])('WHEN %s is typed into a date field THEN the year is refused, not the text (AUT-3328)', (text) => {
    show()
    open()
    for (const label of [copy.dueDate, copy.supplyDate, copy.supplyDateTo]) {
      const field = type(label, text)
      expect(field).toHaveValue(text)
      expect(field).toHaveAttribute('aria-invalid', 'true')
      expect(field).toHaveAccessibleDescription(copy.dateNotes.outOfRange)
    }
    expect(screen.getByTestId('has-unreadable-date')).toHaveTextContent('false')
  })

  it('WHEN a text is no date THEN the fields stay open until it is corrected', () => {
    show()
    open()
    type(copy.dueDate, '31.02.2027')
    expect(screen.getByTestId('has-unreadable-date')).toHaveTextContent('true')
    expect(closeButton()).toBeDisabled()
    type(copy.dueDate, '')
    expect(closeButton()).toBeEnabled()
  })

  it('WHEN dates are only unusual THEN the draft opens with a hint at the fields, and closed the facts say it (AUT-3328)', () => {
    const due = addDays(today, 200)
    show({ dueDate: due, supplyDate: addDays(today, 3) })
    expect(within(fields()!).getByText(copy.dateNotes.dueFar)).toHaveAttribute('role', 'status')
    expect(within(fields()!).getByText(copy.dateNotes.supplyFuture)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(fact(copy.dueDate)).toBe(shown(due))

    fireEvent.click(closeButton())
    expect(fields()).toBeNull()
    expect(fact(copy.dueDate)).toBe(`${shown(due)} (${copy.dateNotes.dueFar})`)
    expect(fact(copy.supplyDate)).toBe(`${shown(addDays(today, 3))} (${copy.dateNotes.supplyFuture})`)
  })
})

describe('the button', () => {
  it('WHEN the fields open and close THEN it says so and keeps the focus', () => {
    show()
    const button = screen.getByRole('button', { name: CHANGE })
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    expect(fields()).toBeInTheDocument()
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(button).toHaveAccessibleName(CLOSE)
    fireEvent.click(button)
    expect(fields()).toBeNull()
    expect(button).toHaveFocus()
  })

  it('WHEN the draft is read-only THEN nothing opens, also not a refused date, but the fact names it', () => {
    role = 'ACCOUNTING'
    const due = addDays(today, -1)
    show({ readOnly: true, dueDate: due })
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
    expect(fields()).toBeNull()
    expect(fact(copy.dueDate)).toBe(`${shown(due)} (${copy.dueBeforeInvoiceDate})`)
  })
})
