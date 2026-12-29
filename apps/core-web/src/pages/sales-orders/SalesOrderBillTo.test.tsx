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
import { DocumentNotices } from '@/components/document/DocumentNotices'
import { createHttpError } from '@/lib/error-utils'
import { ensureNamespaceLoaded, i18n } from '@/lib/i18n'
import { deSales } from '@/test/de-sales'
import { useSalesOrderNotices } from './use-sales-order-notices'
import { SalesOrderParties } from './SalesOrderParties'

function Notices({ order }: { order: SalesOrder }) {
  return <DocumentNotices notices={useSalesOrderNotices(order, { missing: [], retry: null })} />
}

vi.mock('@/api/customers')
vi.mock('@/api/sales-orders')
const authState = vi.hoisted(() => ({ role: 'ADMIN' as string }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(authState.role as FixtureRole) }))
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: { activeRole: authState.role, companyCountryIso: 'AT' } }) }))
vi.mock('@/api/useLegacyOpenItems', () => ({ useLegacyOpenItemOverdueFlag: () => ({ data: undefined }) }))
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
    fireEvent.click(screen.getByRole('combobox', { name: billTo.title }))
    fireEvent.click(await screen.findByRole('option', { name: billTo.self }))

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

  it('WHEN another recipient is saved after a refusal THEN the refusal and its exception are gone', async () => {
    authState.role = 'OWNER'
    const second = { ...FIRM, id: 'cust-3', company_name: 'Muster Handel GmbH' }
    vi.mocked(customersApi.useCustomers).mockReturnValue({ data: { data: [FIRM, second] }, isLoading: false } as never)
    mutateAsync.mockRejectedValueOnce(
      createHttpError('refused', 400, { code: 'CUSTOMER_PAYER_BLOCKED_ORDERS', params: { name: FIRM.company_name, blockReason: 'Offene Rechnungen' } }),
    )
    card(order())
    fireEvent.click(changeButton()!)
    fireEvent.click(screen.getByRole('combobox', { name: billTo.title }))
    fireEvent.click(await screen.findByText(FIRM.company_name))
    await screen.findByTestId('payer-block')
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Kulanz' } })
    expect(screen.getByRole('button', { name: billTo.saveException })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('combobox', { name: billTo.title }))
    fireEvent.click(await screen.findByText(second.company_name))

    await waitFor(() => expect(mutateAsync).toHaveBeenLastCalledWith({ id: 'so-1', data: { billToCustomerId: 'cust-3' } }))
    await waitFor(() => expect(screen.queryByTestId('payer-block')).not.toBeInTheDocument())
    expect(screen.queryByRole('button', { name: billTo.saveException })).not.toBeInTheDocument()
  })

  const ADDRESS = { address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' }
  const named = { id: 'cust-1', first_name: 'Andrea', last_name: 'Steiner', ...ADDRESS }
  it.each([
    ['the customer pays', { customer: named }, `${billTo.self} · Hauptstraße 1, 1010 Wien`],
    ['someone else pays', { customer: named, ...withFirm }, 'Leitner Bau GmbH · Bauweg 1, 1010 Wien'],
    ['the address is abroad', { customer: { ...named, address_zip: '10115', address_city: 'Berlin', address_country: 'DE' } }, `${billTo.self} · Hauptstraße 1, 10115 Berlin, Deutschland`],
    ['only the city is known', { customer: { ...named, address_street: null, address_zip: ' ' } }, `${billTo.self} · Wien`],
    ['no address is stored', {}, billTo.self],
    ['it is a counter sale', { customer: { ...named, is_walk_in: true } }, billTo.self],
  ])('WHEN %s THEN the payer shows the billing address (AUT-4719)', (_name, overrides, expected) => {
    card(order(overrides))

    expect(screen.getByTestId('sales-order-bill-to-value').querySelector('dd')).toHaveTextContent(new RegExp(`^${expected}$`))
  })

  it('WHEN the recipient is blocked for invoicing THEN the order warns', () => {
    const blocked = order({ ...withFirm, bill_to_customer: { ...FIRM, block_level: 'INVOICING', block_reason: 'Mahnstufe 3' } })
    render(
      <MemoryRouter>
        <Notices order={blocked} />
      </MemoryRouter>,
    )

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
