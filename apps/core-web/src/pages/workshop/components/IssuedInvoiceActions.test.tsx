import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Invoice } from '@/api/types'
import { registerGermanUiForTests } from '@/test/german-ui'
import { renderWithQueryClient } from '@/test/render-with-query-client'
import type { WorkshopOrderCheckoutStep } from '../hooks/useWorkshopOrderCheckout'
import { IssuedInvoiceActions } from './IssuedInvoiceActions'

registerGermanUiForTests()

const session = vi.hoisted(() => ({ role: 'SALES' }))
const pdf = vi.hoisted(() => ({ load: vi.fn(), print: vi.fn(), toast: vi.fn() }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(session.role as 'SALES') }))
vi.mock('@/api/invoice-deliveries', () => ({ useInvoiceDeliveries: () => ({ data: { deliveries: [] } }) }))
vi.mock('@/api/invoices', () => ({ generateAndDownloadInvoicePdf: pdf.load }))
vi.mock('@/features/workshop/check-in/print-pdf', () => ({ printPdf: pdf.print }))
vi.mock('sonner', () => ({ toast: { error: pdf.toast } }))
vi.mock('@/pages/sales/InvoiceSendDialog', () => ({
  InvoiceSendDialog: ({ open }: { open: boolean }) => (open ? <div role="dialog">send-dialog</div> : null),
}))

const issued = { id: 'inv-1', status: 'ISSUED', invoice_number: 'RE-2026-0011' } as Invoice

const payRun = vi.fn()
const payStep = {
  offered: true,
  action: { id: 'workOrder.checkoutPay', kind: 'dialog', label: 'Kassieren', isAllowed: () => true, isEnabled: () => true, run: () => payRun() },
  record: { id: 'wo-1' },
  context: {},
  access: accessForRole('SALES'),
} as unknown as WorkshopOrderCheckoutStep

function renderActions(invoice: Invoice | null, step: WorkshopOrderCheckoutStep | null = payStep) {
  renderWithQueryClient(<IssuedInvoiceActions orderId="wo-1" invoice={invoice} payStep={step} />)
}

const buttonNames = () => screen.queryAllByRole('button').map((button) => button.textContent)

describe('IssuedInvoiceActions (AUT-4065)', () => {
  beforeEach(() => {
    session.role = 'SALES'
    vi.clearAllMocks()
    pdf.print.mockImplementation(async (load: () => Promise<Blob>) => void (await load()))
  })
  afterEach(cleanup)

  it('WHEN the invoice is issued THEN print, mail and payment stand in the order', () => {
    renderActions(issued)
    expect(buttonNames()).toEqual(['Drucken', 'Mailen', 'Kassieren'])
  })

  it.each([
    ['there is no invoice', null],
    ['the invoice is a draft', { ...issued, status: 'DRAFT' } as Invoice],
  ])('WHEN %s THEN nothing is shown', (_name, invoice) => {
    renderActions(invoice)
    expect(screen.queryByTestId('issued-invoice-actions')).not.toBeInTheDocument()
  })

  it('WHEN the member may not send or open invoices THEN neither print nor mail is offered', () => {
    session.role = 'TECH'
    renderActions(issued, null)
    expect(buttonNames()).toEqual([])
  })

  it('WHEN payment is not offered to the member THEN there is no payment button', () => {
    renderActions(issued, { ...payStep, offered: false })
    expect(buttonNames()).toEqual(['Drucken', 'Mailen'])
  })

  it('WHEN "Drucken" is pressed THEN the stored PDF goes to the print dialog', async () => {
    renderActions(issued)
    fireEvent.click(screen.getByRole('button', { name: 'Drucken' }))
    await waitFor(() => expect(pdf.load).toHaveBeenCalledWith('inv-1', { readFirst: true }))
    expect(pdf.print).toHaveBeenCalledWith(expect.any(Function), 'invoice_re_2026_0011.pdf')
  })

  it('WHEN the PDF cannot be loaded THEN the error is shown and printing can be tried again', async () => {
    pdf.load.mockRejectedValueOnce(new Error('PDF fehlt'))
    renderActions(issued)
    fireEvent.click(screen.getByRole('button', { name: 'Drucken' }))
    await waitFor(() => expect(pdf.toast).toHaveBeenCalledWith('Fehler beim Erstellen der Rechnungs-PDF'))
    expect(screen.getByRole('button', { name: 'Drucken' })).toBeEnabled()
  })

  it('WHEN "Mailen" is pressed THEN the send dialog opens on the order', () => {
    renderActions(issued)
    fireEvent.click(screen.getByRole('button', { name: 'Mailen' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('send-dialog')
  })

  it('WHEN "Kassieren" is pressed THEN the payment dialog of the order is asked for', () => {
    renderActions(issued)
    fireEvent.click(screen.getByRole('button', { name: 'Kassieren' }))
    expect(payRun).toHaveBeenCalledOnce()
  })
})
