import { useLayoutEffect } from 'react'
import { fireEvent, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import type { Customer, Invoice } from '@/api/types'
import { RecordPage } from '@/components/page/RecordPage'
import { useInvoiceEditor, type InvoiceEditorItem } from '@/hooks/useInvoiceEditor'
import type { DraftDiscount } from '@/lib/invoice-discount'
import { deSales } from '@/test/de-sales'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { InvoiceDraftContext, type InvoiceDraftState } from './invoice-draft-context'
import { InvoiceDraftLines } from './InvoiceDraftLines'

const copy = deSales.invoiceEditor
const customer = { id: 'cust-1', type: 'PRIVATE', address_country: 'AT' } as Customer
const LINES: InvoiceEditorItem[] = [{ tempId: 'l1', description: 'Teil', quantity: 1, unit_price: 100, tax_rate: 20 }]

interface Draft {
  invoice?: Partial<Invoice>
  discount?: DraftDiscount
  readOnly?: boolean
}

/** The lines with the real editor inside the page frame that shows their totals. */
function Page({ invoice, discount, readOnly = false }: Draft) {
  const editor = useInvoiceEditor()
  const { hydrateFromSnapshot } = editor
  useLayoutEffect(() => {
    hydrateFromSnapshot({ customer, dueDate: null, supplyDate: null, supplyDateTo: null, items: LINES, globalDiscount: discount })
  }, [hydrateFromSnapshot, discount])
  const draft = {
    invoice: { id: 'inv-1', status: 'DRAFT', customer, ...invoice },
    editor, readOnly, onRemoveLine: vi.fn(), onOpenPartSearch: vi.fn(),
  } as unknown as InvoiceDraftState
  return (
    <InvoiceDraftContext value={draft}>
      <RecordPage back={{ to: '/', label: 'Zurück' }} title="RE-D-14" totals="live">
        <InvoiceDraftLines />
      </RecordPage>
    </InvoiceDraftContext>
  )
}

const show = (draft: Draft = {}) => renderWithQueryClient(<MemoryRouter><Page {...draft} /></MemoryRouter>)
const field = () => screen.getByLabelText(copy.globalDiscount.label, { selector: 'input' })
const amount = (id: string) => screen.queryByTestId(id)?.querySelector('dd')?.textContent?.replace(/\s/g, ' ')
const bar = () => ['invoice-discount-amount', 'document-total-net', 'document-total-tax-20', 'document-total-gross'].map(amount)

describe('InvoiceDraftLines', () => {
  it('WHEN a line is changed THEN the bar follows with every key', () => {
    show()
    expect(bar()).toEqual([undefined, '€ 100,00', '€ 20,00', '€ 120,00'])
    fireEvent.change(document.getElementById('line-0-quantity')!, { target: { value: '1,5' } })
    expect(bar()).toEqual([undefined, '€ 150,00', '€ 30,00', '€ 180,00'])
  })

  it('WHEN a discount on the whole invoice is typed, changed and cleared THEN the bar shows what it takes off (AUT-3341)', () => {
    show()
    fireEvent.change(field(), { target: { value: '10' } })
    expect(bar()).toEqual(['-€ 10,00', '€ 90,00', '€ 18,00', '€ 108,00'])
    fireEvent.change(screen.getByLabelText(copy.globalDiscount.typeAria), { target: { value: 'FLAT_AMOUNT' } })
    fireEvent.change(field(), { target: { value: '5' } })
    expect(bar()).toEqual(['-€ 5,00', '€ 95,00', '€ 19,00', '€ 114,00'])
    fireEvent.change(field(), { target: { value: '' } })
    expect(bar()).toEqual([undefined, '€ 100,00', '€ 20,00', '€ 120,00'])
  })

  it.each([
    ['PERCENTAGE', 101, copy.discountErrors.percent],
    ['FLAT_AMOUNT', 100.01, copy.discountErrors.amount.replace('{{max}}', '€ 100,00')],
  ] as const)('WHEN the stored discount is %s %d THEN the field refuses it', (type, value, message) => {
    show({ discount: { type, value } })
    expect(screen.getByRole('alert')).toHaveTextContent(message)
    expect(field()).toHaveAttribute('aria-invalid', 'true')
  })

  it('WHEN the margin scheme applies THEN there is its note instead of a discount, and only gross in the bar', () => {
    show({ invoice: { tax_mode: 'MARGIN_SCHEME', margin_scheme_legal_note: 'Differenzbesteuerung' } })
    expect(screen.getByText('Differenzbesteuerung')).toBeInTheDocument()
    expect(screen.queryByLabelText(copy.globalDiscount.typeAria)).not.toBeInTheDocument()
    expect(screen.getByTestId('document-totals').querySelectorAll('dt')).toHaveLength(1)
    expect(amount('document-total-gross')).toBe('€ 120,00')
    // No VAT is stated, so the amounts are not called net.
    expect(screen.queryByText(deSales.orders.create.columns.total)).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: copy.lineItemsTable.total, hidden: true })).toBeInTheDocument()
  })

  it.each([
    ['a discount', { type: 'PERCENTAGE' as const, value: 10 }, '-€ 10,00'],
    ['no discount', undefined, null],
  ])('WHEN a read-only draft has %s THEN it is text, without a field', (_case, discount, text) => {
    show({ readOnly: true, discount })
    const line = screen.queryByText(new RegExp(`^${copy.globalDiscount.label}`))
    expect(line?.textContent?.replace(/\s/g, ' ') ?? null).toBe(text && `${copy.globalDiscount.label}: ${text}`)
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
  })
})
