import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as customersApi from '@/api/customers'
import * as workshopApi from '@/api/workshop'
import * as approvalApi from '@/api/workshop/payer-approval'
import { PayerReferenceHint } from '@/features/workshop/check-in/PayerReferenceHint'
import { estimateRecipientOf } from '@/features/workshop/payer-references'
import type { WorkshopOrder } from '@/api/types'
import { DocumentMoreMenu } from '@/components/document/DocumentMoreMenu'
import { chooseFromMoreMenu } from '@/test/more-menu'
import { i18n } from '@/lib/i18n'
import { deWorkshop } from '@/test/de-workshop'
import { OrderPayerApproval, useOrderPayerApproval } from './OrderPayerApproval'
import { toLimitAmount } from './PayerApprovalDialog'
import { PayerReferenceIssueControl } from './PayerReferenceIssueControl'

vi.mock('@/api/workshop')
vi.mock('@/api/workshop/payer-approval')
vi.mock('@/api/customers')
const authState = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role as FixtureRole) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: authState.role } }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const driver = { id: 'cust-1', type: 'PRIVATE', first_name: 'Dora', last_name: 'Fahrerin' }
const leasing = {
  id: 'cust-2',
  type: 'COMPANY',
  company_name: 'Muster Leasing GmbH',
  requires_order_number: true,
  requires_approval: true,
}

function order(overrides: Record<string, unknown> = {}) {
  return {
    id: 'wo-1',
    status: 'INTAKE',
    customer_id: driver.id,
    customer: driver,
    bill_to_customer_id: null,
    bill_to_customer: null,
    ...overrides,
  } as never
}

const PAYER_MENU = deWorkshop.orderPage.side.payerChange

/** The approval as the side card shows it: its entry in the payer menu, its fields below. */
function PayerApproval({ order: value }: { order: WorkshopOrder }) {
  const approval = useOrderPayerApproval(value)
  return (
    <>
      <DocumentMoreMenu entries={approval.entries} label={PAYER_MENU} />
      <OrderPayerApproval approval={approval} />
    </>
  )
}

const leased = { bill_to_customer_id: leasing.id, bill_to_customer: leasing }
const texts = deWorkshop.payerApproval

describe('payer approval on the order (AUT-4588)', () => {
  const update = vi.fn()
  const record = vi.fn()

  beforeEach(async () => {
    vi.clearAllMocks()
    authState.role = 'ADMIN'
    await i18n.changeLanguage('de')
    update.mockResolvedValue({})
    record.mockResolvedValue(undefined)
    vi.mocked(workshopApi.useUpdateWorkshopOrder).mockReturnValue({ mutateAsync: update, isPending: false } as never)
    vi.mocked(approvalApi.useRecordPayerApproval).mockReturnValue({ mutateAsync: record, isPending: false } as never)
    vi.mocked(customersApi.useCustomers).mockReturnValue({ data: { data: [] }, isLoading: false } as never)
  })

  afterEach(cleanup)

  it('asks for nothing on a private order until the menu does', async () => {
    render(<PayerApproval order={order()} />)

    expect(screen.queryByTestId('order-payer-approval')).not.toBeInTheDocument()
    await chooseFromMoreMenu(PAYER_MENU, texts.approver)
    expect(await screen.findByLabelText(texts.approver)).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: PAYER_MENU })).not.toBeInTheDocument()
  })

  it('saves the payer as approver', async () => {
    render(<PayerApproval order={order(leased)} />)

    fireEvent.change(screen.getByLabelText(texts.approver), { target: { value: 'PAYER' } })

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith({ id: 'wo-1', approverKind: 'PAYER', approverCustomerId: undefined }),
    )
  })

  it('names the missing numbers and saves the order number', async () => {
    render(<PayerApproval order={order(leased)} />)

    expect(screen.getByTestId('payer-missing')).toHaveTextContent(texts.missingOrderNumber)
    expect(screen.getByTestId('payer-missing')).toHaveTextContent(texts.missingApproval)
    fireEvent.change(screen.getByLabelText(texts.orderNumber), { target: { value: ' PO-4588 ' } })
    fireEvent.click(screen.getByRole('button', { name: texts.save }))

    await waitFor(() => expect(update).toHaveBeenCalledWith({ id: 'wo-1', payerOrderNumber: 'PO-4588' }))
  })

  it('shows what the work is above the approved limit', () => {
    render(
      <PayerApproval
        order={order({
          ...leased,
          payer_approval_number: 'FR-77',
          payer_approval_date: new Date().toISOString(),
          payer_approval_name: 'Herr Leasing',
          approvalLimitCheck: { source: 'PAYER', exceeded: true, limit_cents: 50000, missing_gross: '120.00' },
        })}
      />,
    )

    expect(screen.getByTestId('payer-approval-summary')).toHaveTextContent('FR-77')
    expect(screen.getByTestId('payer-approval-limit')).toHaveTextContent(/500,00.*120,00/)
  })

  it('records an approval by phone with number and limit', async () => {
    render(<PayerApproval order={order(leased)} />)
    fireEvent.click(screen.getByRole('button', { name: texts.record }))

    fireEvent.change(screen.getByLabelText(texts.number), { target: { value: 'FR-77' } })
    fireEvent.change(screen.getByLabelText(texts.limit), { target: { value: '500,00' } })
    fireEvent.change(screen.getByLabelText(`${texts.name} *`), { target: { value: 'Herr Leasing' } })
    fireEvent.click(screen.getAllByRole('button', { name: texts.save }).at(-1)!)

    await waitFor(() =>
      expect(record).toHaveBeenCalledWith(
        expect.objectContaining({ orderId: 'wo-1', number: 'FR-77', limitAmount: '500.00', name: 'Herr Leasing', file: null }),
      ),
    )
    await waitFor(() => expect(toast.success).toHaveBeenCalled())
  })

  it('refuses a missing name and keeps the server error in the dialog', async () => {
    record.mockRejectedValue(new Error('boom'))
    render(<PayerApproval order={order(leased)} />)
    fireEvent.click(screen.getByRole('button', { name: texts.record }))
    const save = () => fireEvent.click(screen.getAllByRole('button', { name: texts.save }).at(-1)!)

    save()
    expect(await screen.findByText(texts.missingFields)).toBeInTheDocument()
    expect(record).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(`${texts.name} *`), { target: { value: 'Herr Leasing' } })
    save()
    expect(await screen.findByText(texts.saveFailed)).toBeInTheDocument()
  })

  it('is read-only once the order is invoiced', () => {
    render(<PayerApproval order={order({ ...leased, status: 'INVOICED', payer_order_number: 'PO-4588' })} />)

    expect(screen.getByText('PO-4588')).toBeInTheDocument()
    expect(screen.queryByLabelText(texts.approver)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: texts.record })).not.toBeInTheDocument()
  })

  it('reads limit amounts with comma or point and refuses the rest', () => {
    expect([toLimitAmount('500'), toLimitAmount('500,5'), toLimitAmount(''), toLimitAmount('5 00')]).toEqual([
      '500.00',
      '500.50',
      '',
      null,
    ])
  })

  it('sends the estimate to the chosen approver, else to the driver', () => {
    expect(estimateRecipientOf(order({ ...leased, approver_kind: 'PAYER' }))).toBe(leasing)
    expect(estimateRecipientOf(order(leased))).toBe(driver)
  })

  it('reminds at check-in of missing numbers and stays silent for a private order', () => {
    const { rerender } = render(<PayerReferenceHint order={order(leased)} />, { wrapper: MemoryRouter })
    expect(screen.getByTestId('check-in-payer-hint')).toHaveTextContent(texts.missingApproval)
    expect(screen.getByRole('link', { name: texts.toOrder })).toHaveAttribute('href', '/workshop/orders/wo-1')

    rerender(<PayerReferenceHint order={order()} />)
    expect(screen.queryByTestId('check-in-payer-hint')).not.toBeInTheDocument()
  })

  it('lets owner and admin give a reason at the invoice', () => {
    const onReasonChange = vi.fn()
    render(<PayerReferenceIssueControl missing={{ orderNumber: true, approval: false }} onReasonChange={onReasonChange} />)

    fireEvent.change(screen.getByLabelText(texts.overrideReason), { target: { value: ' Folgt per Fax ' } })

    expect(onReasonChange).toHaveBeenLastCalledWith('Folgt per Fax')
  })

  it('offers no reason to a sales user', () => {
    authState.role = 'SALES'
    render(<PayerReferenceIssueControl missing={{ orderNumber: false, approval: true }} onReasonChange={vi.fn()} />)

    expect(screen.getByText(texts.ownerAdminOnly)).toBeInTheDocument()
    expect(screen.queryByLabelText(texts.overrideReason)).not.toBeInTheDocument()
  })
})
