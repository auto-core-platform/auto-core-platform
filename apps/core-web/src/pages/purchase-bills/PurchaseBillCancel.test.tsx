import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as purchaseInvoicesApi from '@/api/usePurchaseInvoices'
import deFinance from '../../../../../locales/de/finance.json'
import PurchaseBillDetailPage from './PurchaseBillDetailPage'

vi.mock('@/api/usePurchaseInvoices')
let role: FixtureRole = 'ADMIN'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const CANCEL = deFinance.purchaseBills.cancel
const baseBill = {
  id: 'pb-1',
  status: 'POSTED',
  vendor_invoice_number: 'ER-2026-17',
  vendor: { name: 'Teile GmbH' },
  total_amount: '100.00',
  paid_amount: '0.00',
  open_amount: '100.00',
  payments: [] as unknown[],
  invoice_date: '2026-10-01',
  due_date: '2026-10-31',
  lines: [{ id: 'l1', description: 'Bremsbeläge', quantity: '2', unit_price: '50.00', line_total: '100.00' }],
}
const activePayment = {
  id: 'pay-1', paid_at: '2026-12-01T00:00:00.000Z', amount: '100.00', discount_amount: '0.00', note: null,
  recorded_by_user: null, cancelled_at: null, cancelled_by_user: null, cancel_reason: null,
}

const cancelMutate = vi.fn()
const copyMutate = vi.fn()

function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>
}

function renderBill(bill: unknown) {
  vi.mocked(purchaseInvoicesApi.usePurchaseInvoice).mockReturnValue(
    { data: bill, isLoading: false, error: null } as unknown as ReturnType<typeof purchaseInvoicesApi.usePurchaseInvoice>,
  )
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/purchase-bills/pb-1']}>
        <LocationProbe />
        <Routes>
          <Route path="/purchase-bills/:id" element={<PurchaseBillDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('PurchaseBillDetailPage cancel (AUT-1539)', () => {
  beforeEach(() => {
    role = 'ADMIN'
    vi.mocked(purchaseInvoicesApi.usePayPurchaseInvoice).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.usePayPurchaseInvoice>,
    )
    vi.mocked(purchaseInvoicesApi.useCancelPurchaseInvoicePayment).mockReturnValue(
      { mutateAsync: vi.fn(), isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useCancelPurchaseInvoicePayment>,
    )
    vi.mocked(purchaseInvoicesApi.useCancelPurchaseInvoice).mockReturnValue(
      { mutateAsync: cancelMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useCancelPurchaseInvoice>,
    )
    vi.mocked(purchaseInvoicesApi.useCopyPurchaseInvoiceAsDraft).mockReturnValue(
      { mutateAsync: copyMutate, isPending: false } as unknown as ReturnType<typeof purchaseInvoicesApi.useCopyPurchaseInvoiceAsDraft>,
    )
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it('WHEN a posted, unpaid bill is cancelled with a reason THEN the reason is sent', async () => {
    cancelMutate.mockResolvedValue({ id: 'pb-1' })
    renderBill(baseBill)

    fireEvent.click(screen.getByRole('button', { name: CANCEL.action }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(CANCEL.reason), { target: { value: ' Zahlendreher ' } })
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL.confirm }))

    await waitFor(() => expect(cancelMutate).toHaveBeenCalledWith({ id: 'pb-1', reason: 'Zahlendreher' }))
  })

  it('WHEN the reason is empty THEN a required message shows and nothing is sent', () => {
    renderBill(baseBill)

    fireEvent.click(screen.getByRole('button', { name: CANCEL.action }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: CANCEL.confirm }))

    expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(CANCEL.reasonRequired)
    expect(cancelMutate).not.toHaveBeenCalled()
  })

  it('WHEN the server rejects the cancel THEN the error stays in the dialog', async () => {
    cancelMutate.mockRejectedValue(new Error('boom'))
    renderBill(baseBill)

    fireEvent.click(screen.getByRole('button', { name: CANCEL.action }))
    const dialog = screen.getByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(CANCEL.reason), { target: { value: 'x' } })
    fireEvent.click(within(dialog).getByRole('button', { name: CANCEL.confirm }))

    expect(await within(dialog).findByRole('alert')).toBeInTheDocument()
  })

  it('WHEN the bill is paid or has payments THEN there is no cancel button, only the hint', () => {
    renderBill({ ...baseBill, status: 'POSTED', payments: [activePayment], paid_amount: '40.00' })
    expect(screen.queryByRole('button', { name: CANCEL.action })).toBeNull()
    expect(screen.getByTestId('purchase-bill-cancel-hint')).toBeInTheDocument()
    cleanup()
    renderBill({ ...baseBill, status: 'PAID', payments: [activePayment], paid_amount: '100.00', open_amount: '0.00' })
    expect(screen.queryByRole('button', { name: CANCEL.action })).toBeNull()
    expect(screen.getByTestId('purchase-bill-cancel-hint')).toBeInTheDocument()
  })

  it('WHEN a bill is cancelled THEN who, when and why show, and Als Entwurf kopieren opens the new draft', async () => {
    copyMutate.mockResolvedValue({ id: 'draft-9' })
    renderBill({
      ...baseBill,
      status: 'CANCELLED',
      cancelled_at: '2026-12-09T09:30:00.000Z',
      cancelled_by_user: { id: 'u1', firstName: 'Anna', lastName: 'Buch', email: 'a@example.com' },
      cancel_reason: 'Zahlendreher in der Nummer',
    })

    const notice = screen.getByTestId('purchase-bill-cancelled')
    expect(notice).toHaveTextContent('Anna Buch')
    expect(notice).toHaveTextContent('Zahlendreher in der Nummer')
    expect(screen.queryByRole('button', { name: CANCEL.action })).toBeNull()
    expect(screen.queryByRole('button', { name: deFinance.actions.markAsPaid })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: CANCEL.copyAsDraft }))
    await waitFor(() => expect(copyMutate).toHaveBeenCalledWith('pb-1'))
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/purchase-bills/draft-9'))
  })

  it.each<FixtureRole>(['TECH', 'DEMO'])('WHEN the role %s lacks the permission THEN no cancel or copy button shows', (denied) => {
    role = denied
    renderBill(baseBill)
    expect(screen.queryByRole('button', { name: CANCEL.action })).toBeNull()
    cleanup()
    renderBill({ ...baseBill, status: 'CANCELLED', cancelled_at: '2026-12-09T09:30:00.000Z', cancel_reason: 'x' })
    expect(screen.queryByRole('button', { name: CANCEL.copyAsDraft })).toBeNull()
  })
})
