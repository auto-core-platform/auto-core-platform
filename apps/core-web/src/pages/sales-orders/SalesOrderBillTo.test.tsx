import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import type { FixtureRole } from '@/access/role-permissions'
import * as customersApi from '@/api/customers'
import * as salesOrdersApi from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createHttpError } from '@/lib/error-utils'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { deSales } from '@/test/de-sales'
import { SalesOrderParties } from './SalesOrderParties'

vi.mock('@/api/customers')
vi.mock('@/api/sales-orders')
const authState = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role as FixtureRole) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: authState.role } }) }))
vi.mock('@/components/customers/OverdueInvoicesHint', () => ({ OverdueInvoicesHint: () => null }))
vi.mock('@/components/sales/CustomerSearch', () => ({ CustomerSearch: () => null }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const billTo = deSales.orders.detail.billTo

const FIRM = {
  id: 'cust-2',
  type: 'COMPANY',
  company_name: 'Leitner Bau GmbH',
  first_name: 'Lea',
  last_name: 'Leitner',
  address_street: 'Bauweg 1',
  address_zip: '1010',
  address_city: 'Wien',
  vat_id: 'ATU12345678',
}

const order = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'so-1',
    order_number: 'SO-1',
    status: 'DRAFT',
    customer_id: 'cust-1',
    customer: { id: 'cust-1', first_name: 'Andrea', last_name: 'Steiner' },
    items: [],
    bill_to_customer: null,
    ...overrides,
  }) as unknown as SalesOrder

const withFirm = { bill_to_customer_id: 'cust-2', bill_to_customer: FIRM }

const card = (value: SalesOrder) =>
  render(
    <MemoryRouter>
      <SalesOrderParties order={value} />
    </MemoryRouter>,
  )

const changeButton = () => screen.queryByRole('button', { name: deSales.orders.detail.partiesChange })

describe('sales order invoice recipient (AUT-3337)', () => {
  const mutateAsync = vi.fn()

  beforeEach(async () => {
    vi.clearAllMocks()
    await i18n.changeLanguage('de')
    await ensureNamespaceLoaded('sales')
    mutateAsync.mockResolvedValue({ id: 'so-1' })
    vi.mocked(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync, isPending: false } as never)
    vi.mocked(customersApi.useCustomers).mockReturnValue({
      data: { data: [{ id: 'cust-1', type: 'PRIVATE', first_name: 'Andrea', last_name: 'Steiner' }, FIRM] },
      isLoading: false,
    } as never)
    vi.mocked(customersApi.useCustomer).mockReturnValue({ data: undefined } as never)
  })

  afterEach(() => {
    authState.role = 'ADMIN'
    cleanup()
  })

  it('WHEN a recipient is stored THEN the order names it', () => {
    card(order(withFirm))

    expect(screen.getByTestId('sales-order-bill-to-value')).toHaveTextContent('Leitner Bau GmbH')
  })

  it('WHEN nobody else is billed THEN the order says the customer pays', () => {
    card(order())

    expect(screen.getByTestId('sales-order-bill-to-value')).toHaveTextContent(billTo.self)
  })

  it('WHEN the order is a counter sale of the walk-in customer THEN no recipient change is offered (AUT-3368)', () => {
    card(order({ customer: { is_walk_in: true } }))

    expect(changeButton()).not.toBeInTheDocument()
  })

  it('WHEN another recipient is picked THEN it is saved on the order', async () => {
    card(order())

    fireEvent.click(changeButton()!)
    fireEvent.click(screen.getByRole('combobox', { name: billTo.title }))
    fireEvent.click(await screen.findByText('Leitner Bau GmbH'))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { billToCustomerId: 'cust-2' } }),
    )
    expect(toast.success).toHaveBeenCalledWith(billTo.saved)
  })

  it('WHEN the recipient is removed THEN null is saved', async () => {
    card(order(withFirm))

    fireEvent.click(changeButton()!)
    fireEvent.click(screen.getByRole('button', { name: billTo.clear }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { billToCustomerId: null } }),
    )
  })

  it('WHEN the picked recipient is blocked THEN the owner saves it with a reason', async () => {
    authState.role = 'OWNER'
    mutateAsync.mockRejectedValueOnce(
      createHttpError('refused', 400, {
        code: 'CUSTOMER_PAYER_BLOCKED_ORDERS',
        params: { name: 'Leitner Bau GmbH', blockReason: 'Offene Rechnungen' },
      }),
    )
    card(order())
    fireEvent.click(changeButton()!)
    fireEvent.click(screen.getByRole('combobox', { name: billTo.title }))
    fireEvent.click(await screen.findByText('Leitner Bau GmbH'))
    await screen.findByTestId('payer-block')

    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Kulanz' } })
    fireEvent.click(screen.getByRole('button', { name: billTo.saveException }))

    await waitFor(() =>
      expect(mutateAsync).toHaveBeenLastCalledWith({
        id: 'so-1',
        data: { billToCustomerId: 'cust-2', overrideCustomerBlock: true, blockOverrideReason: 'Kulanz' },
      }),
    )
  })

  it('WHEN the recipient is blocked for invoicing THEN the order warns', () => {
    card(order({ ...withFirm, bill_to_customer: { ...FIRM, block_level: 'INVOICING', block_reason: 'Mahnstufe 3' } }))

    expect(screen.getByRole('alert')).toHaveTextContent(`${billTo.blocked}: Mahnstufe 3`)
  })

  it('WHEN the order can no longer change THEN there is no change button', () => {
    card(order({ ...withFirm, invoice: { id: 'inv-1' } }))

    expect(changeButton()).not.toBeInTheDocument()
  })

  it('WHEN the role may update orders THEN Cmd+K offers the change', () => {
    function PaletteProbe() {
      const items = useCurrentRecordActions({ entity: 'sales_order', id: 'so-1' })
      return <output data-testid="palette-ids">{items.map((item) => item.id).join(',')}</output>
    }
    render(
      <MemoryRouter>
        <SalesOrderParties order={order()} />
        <PaletteProbe />
      </MemoryRouter>,
    )

    expect(screen.getByTestId('palette-ids')).toHaveTextContent('salesOrder.editBillTo')
  })
})
