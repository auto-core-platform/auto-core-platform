import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import * as customersApi from '@/api/customers'
import * as salesOrdersApi from '@/api/sales-orders'
import type { SalesOrder } from '@/api/types'
import { deSales } from '@/test/de-sales'
import { registerOrderFlush } from './sales-order-edit-flush'
import { SalesOrderRecipientControls } from './SalesOrderRecipientControls'

vi.mock('@/api/customers')
vi.mock('@/api/sales-orders')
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

const changeButton = () => screen.queryByRole('button', { name: deSales.orders.detail.changeCustomer })
const vehicleSelect = () => screen.queryByRole('combobox', { name: deSales.orders.create.vehicleLabel })

function chooseVehicle(name: string | RegExp) {
  fireEvent.keyDown(vehicleSelect()!, { key: 'Enter' })
  fireEvent.click(screen.getByRole('option', { name }))
}

describe('SalesOrderRecipientControls (AUT-3376)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    auth.role = 'SALES'
    mutateAsync.mockResolvedValue({})
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync, isPending: false })
    ownVehicles([golf, polo])
  })
  afterEach(() => cleanup())

  it('sends only the new customer, so the lines stay and the server clears the vehicle', async () => {
    render(<SalesOrderRecipientControls order={order({ status: 'CONFIRMED', vehicle: golf })} />)
    fireEvent.click(changeButton()!)
    fireEvent.click(screen.getByRole('button', { name: 'pick second customer' }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { customer_id: 'cust-2' } }))
    expect(changeButton()).toBeInTheDocument()
  })

  it('closes the customer search on cancel without saving', () => {
    render(<SalesOrderRecipientControls order={order()} />)
    fireEvent.click(changeButton()!)
    fireEvent.click(screen.getByRole('button', { name: deSales.orders.detail.changeCancel }))

    expect(changeButton()).toBeInTheDocument()
    expect(mutateAsync).not.toHaveBeenCalled()
  })

  it('adds a missing vehicle', async () => {
    render(<SalesOrderRecipientControls order={order()} />)
    chooseVehicle(/W-12345A/)
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { vehicle_id: 'veh-1' } }))
  })

  it('removes the vehicle with "none"', async () => {
    render(<SalesOrderRecipientControls order={order({ vehicle: golf })} />)
    chooseVehicle(deSales.orders.create.vehicleNone)
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledWith({ id: 'so-1', data: { vehicle_id: null } }))
  })

  it('shows no vehicle select for a customer without vehicles', () => {
    ownVehicles([])
    render(<SalesOrderRecipientControls order={order()} />)
    expect(vehicleSelect()).not.toBeInTheDocument()
    expect(changeButton()).toBeInTheDocument()
  })

  it('says why a change was refused', async () => {
    mutateAsync.mockRejectedValue(new Error('boom'))
    render(<SalesOrderRecipientControls order={order()} />)
    chooseVehicle(/W-12345A/)
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deSales.errors.generic))
  })

  it('changes nothing while pending line edits cannot be saved', async () => {
    const flush = vi.fn().mockResolvedValue(false)
    const unregister = registerOrderFlush('so-1', flush)
    render(<SalesOrderRecipientControls order={order()} />)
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
    render(<SalesOrderRecipientControls order={order(overrides)} />)
    expect(changeButton()).not.toBeInTheDocument()
    expect(vehicleSelect()).not.toBeInTheDocument()
  })
})
