import { useMutationState } from '@tanstack/react-query'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import { fetchWithAuth } from '@/api/client'
import { useInvoice, useUpdateInvoice } from '@/api/sales'
import type { Customer, Invoice } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import { InvoiceDraftContext, type InvoiceDraftState } from './invoice-draft-context'
import { InvoiceDraftOrderNumber } from './InvoiceDraftOrderNumber'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))

const copy = deSales.orders.customerNumber
const invoice = (invoiceOnly: boolean) =>
  ({
    id: 'inv-1',
    status: 'DRAFT',
    customer_id: 'cust-a',
    sales_order_id: 'so-1',
    sales_order: { order_number: 'SO-1', invoice_only: invoiceOnly, payer_order_number: null },
  }) as unknown as Invoice

/** The card with the draft read from the cache and a button that saves the draft like the autosave does. */
function Draft({ recipient, lines }: { recipient: string; lines: number }) {
  const { data } = useInvoice('inv-1')
  const update = useUpdateInvoice()
  const saved = useMutationState({ filters: { status: 'success' } }).length
  if (!data) return null
  const customer = { id: recipient, requires_order_number: true } as Customer
  const draft = { invoice: data, editor: { customer, items: Array(lines) }, readOnly: false } as unknown as InvoiceDraftState
  return (
    <InvoiceDraftContext value={draft}>
      <InvoiceDraftOrderNumber />
      <button type="button" onClick={() => update.mutate({ id: 'inv-1', payload: { customerId: data.customer_id, items: [] } })}>
        save draft
      </button>
      <output>{saved}</output>
    </InvoiceDraftContext>
  )
}

function show(read: Invoice, props: { recipient?: string; lines?: number } = {}) {
  let reads = 0
  vi.mocked(fetchWithAuth).mockImplementation(async (_url, init) => {
    if (init?.method === 'PATCH') {
      const answer = { ...read, sales_order: undefined }
      return new Response(JSON.stringify(answer), { status: 200 })
    }
    // Only the first read answers, so the test sees the cache as the save answer left it.
    if (reads++ > 0) return new Promise<Response>(() => {})
    return new Response(JSON.stringify(read), { status: 200 })
  })
  return renderWithQueryClient(<Draft recipient={props.recipient ?? 'cust-a'} lines={props.lines ?? 1} />)
}

describe('InvoiceDraftOrderNumber', () => {
  it('AUT-4910: WHEN a draft save answers without the order THEN the typed number is still there', async () => {
    show(invoice(true))
    const card = within(await screen.findByTestId('customer-order-number'))
    fireEvent.click(card.getByRole('button', { name: copy.empty }))
    fireEvent.change(card.getByRole('textbox', { name: copy.label }), { target: { value: 'PO-5' } })

    fireEvent.click(screen.getByRole('button', { name: 'save draft' }))
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1'))

    expect(screen.getByRole('textbox', { name: copy.label })).toHaveValue('PO-5')
  })

  it.each([
    ['free invoice without a line', true, 0, copy.addLineFirst],
    ['free invoice', true, 1, copy.saveRecipientFirst],
    ['real order', false, 1, copy.saveRecipientFirst],
  ])('AUT-4910: WHEN the new recipient of a %s is not saved yet THEN no number can be entered', async (_case, invoiceOnly, lines, reason) => {
    show(invoice(invoiceOnly), { recipient: 'cust-b', lines })
    const card = within(await screen.findByTestId('customer-order-number'))

    expect(card.getByText(reason)).toBeInTheDocument()
    expect(card.queryByRole('button')).toBeNull()
    expect(card.queryByRole('textbox')).toBeNull()
  })
})
