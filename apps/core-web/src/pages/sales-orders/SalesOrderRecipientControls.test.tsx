import type { ReactElement } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as customersApi from '@/api/customers'
import * as salesOrdersApi from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { registerOrderFlush } from './sales-order-edit-flush'
import { SalesOrderParties } from './SalesOrderParties'

vi.mock('@/api/customers')
vi.mock('@/api/sales-orders')
vi.mock('@/components/customers/OverdueInvoicesHint', () => ({ OverdueInvoicesHint: () => null }))
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }))
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: { id: string }) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'cust-2' })}>pick second customer</button>
  ),
}))
const auth = vi.hoisted(() => ({ role: 'SALES' as 'SALES' | 'ACCOUNTING' | 'TECH' }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(auth.role) }))

const golf = { id: 'veh-1', make: 'VW', model: 'Golf', plate: 'W-12345A' }
const polo = { id: 'veh-2', make: 'VW', model: 'Polo', plate: null }
const order = (overrides: Record<string, unknown> = {}) =>
  ({ id: 'so-1', status: 'DRAFT', invoice: null, customer: { id: 'cust-1' }, vehicle: null, items: [], ...overrides }) as unknown as SalesOrder

const asMock = (fn: unknown) => fn as ReturnType<typeof vi.fn>
const mutateAsync = vi.fn()
const ownVehicles = (vehicles: unknown[]) =>
  asMock(customersApi.useCustomer).mockReturnValue({ data: { id: 'cust-1', vehicles } })

const renderParties = (parties: ReactElement) => render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>{parties}</MemoryRouter>
    </QueryClientProvider>,
  )
const changeButton = () => screen.queryByRole('button', { name: deSales.orders.detail.partiesChange })
const closeButton = () => screen.queryByRole('button', { name: deSales.orders.detail.partiesClose })
const vehicleSelect = () => screen.queryByRole('combobox', { name: deSales.orders.create.vehicleLabel })

function chooseVehicle(name: string | RegExp) {
  fireEvent.click(changeButton()!)
  fireEvent.keyDown(vehicleSelect()!, { key: 'Enter' })
  fireEvent.click(screen.getByRole('option', { name }))
}

describe('customer and vehicle of a stored order (AUT-3376)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.role = 'SALES'
    mutateAsync.mockResolvedValue({})
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync, isPending: false })
    ownVehicles([golf, polo])
    asMock(customersApi.useCustomers).mockReturnValue({ data: undefined, isLoading: false })
  })
  afterEach(() => cleanup())

  it('sends only the new customer, so the lines stay and the server clears the vehicle', async () => {
    renderParties(<SalesOrderParties order={order({ status: 'CONFIRMED', vehicle: golf })} />)
    fireEvent.click(changeButton()!)
    fireEvent.click(screen.getByRole('button', { name: 'pick second customer' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { customer_id: 'cust-2' } }))
    // The fields stay open: after a new customer the vehicle is often next.
    expect(vehicleSelect()).toBeInTheDocument()
  })

  it.each([['SALES', 2], ['TECH', 0]] as const)('as %s customer and vehicle are %i links', (role, count) => {
    auth.role = role
    renderParties(<SalesOrderParties order={order({ vehicle: golf, customer: { id: 'cust-1', type: 'COMPANY', company_name: 'Muster GmbH' } })} />)
    expect(screen.getByText('Muster GmbH')).toBeInTheDocument()
    expect(screen.queryAllByRole('link')).toHaveLength(count)
  })

  it('closes the fields without saving and puts the focus back on "Ändern"', () => {
    renderParties(<SalesOrderParties order={order()} />)
    fireEvent.click(changeButton()!)
    fireEvent.click(closeButton()!)

    expect(changeButton()).toHaveFocus()
    expect(vehicleSelect()).not.toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('adds a missing vehicle', async () => {
    renderParties(<SalesOrderParties order={order()} />)
    chooseVehicle(/W-12345A/)
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { vehicle_id: 'veh-1' } }))
  })

  it('removes the vehicle with "none"', async () => {
    renderParties(<SalesOrderParties order={order({ vehicle: golf })} />)
    chooseVehicle(deSales.orders.create.vehicleNone)
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { vehicle_id: null } }))
  })

  it('shows no vehicle select for a customer without vehicles', () => {
    ownVehicles([])
    renderParties(<SalesOrderParties order={order()} />)
    fireEvent.click(changeButton()!)
    expect(closeButton()).toBeInTheDocument()
    expect(vehicleSelect()).not.toBeInTheDocument()
  })

  it('says why a change was refused', async () => {
    mutateAsync.mockRejectedValue(new Error('boom'))
    renderParties(<SalesOrderParties order={order()} />)
    chooseVehicle(/W-12345A/)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSales.errors.generic))
  })

  it('changes nothing while pending line edits cannot be saved', async () => {
    const flush = vi.fn().mockResolvedValue(false)
    const unregister = registerOrderFlush('so-1', flush)
    renderParties(<SalesOrderParties order={order()} />)
    chooseVehicle(/W-12345A/)

    await waitFor(() => expect(flush).toHaveBeenCalled())
    expect(mutateAsync).not.toHaveBeenCalled()
    unregister()
  })

  it.each([
    ['an invoiced order', 'SALES', { status: 'INVOICED' }],
    ['a cancelled order', 'SALES', { status: 'CANCELLED' }],
    ['an order with an invoice draft', 'SALES', { invoice: { id: 'inv-1' } }],
    ['the ACCOUNTING role', 'ACCOUNTING', {}],
    ['the TECH role', 'TECH', {}],
  ] as const)('offers no change for %s', (_name, role, overrides) => {
    auth.role = role
    renderParties(<SalesOrderParties order={order(overrides)} />)
    expect(changeButton()).not.toBeInTheDocument()
    expect(vehicleSelect()).not.toBeInTheDocument()
  })

  it('shows customer, vehicle and payer once, with the e-mail or else the phone (AUT-4719)', () => {
    const customer = { id: 'cust-1', first_name: 'Eva', last_name: 'Muster', email: null, phone: '+43 1 234' }
    renderParties(<SalesOrderParties order={order({ status: 'INVOICED', customer, vehicle: { ...golf, vin: 'WVWZZZ1JZXW000001' } })} />)
    expect(screen.getByRole('link', { name: 'Eva Muster' })).toHaveAttribute('href', '/customers/cust-1')
    expect(screen.getByTestId('sales-order-customer')).toHaveTextContent('+43 1 234')
    expect(screen.getAllByRole('link', { name: /W-12345A/ })).toHaveLength(1)
    expect(screen.getByTestId('sales-order-vehicle')).toHaveTextContent('WVWZZZ1JZXW000001')
    expect(screen.getByTestId('sales-order-bill-to-value')).toHaveTextContent(deSales.orders.detail.billTo.self)
  })

  it('gives the walk-in customer neither a profile link nor "Ändern", only the company invoice (AUT-3368)', () => {
    const customer = { id: 'cust-1', first_name: 'Lauf', last_name: 'Kundschaft', email: 'x@example.com', is_walk_in: true }
    renderParties(<SalesOrderParties order={order({ customer })} />)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByTestId('sales-order-customer')).not.toHaveTextContent('x@example.com')
    expect(changeButton()).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: deSales.orders.walkIn.companyInvoice })).toBeInTheDocument()
  })
})
