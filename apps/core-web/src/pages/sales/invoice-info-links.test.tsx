import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toAccess } from '@/access/access'
import type { Invoice } from '@/api/types'
import { InvoiceCustomerRow, InvoiceOriginOrderRow, InvoiceVehicleRow } from './invoice-info-links'

let mockPermissions: string[] = []
vi.mock('@/access/use-access', () => ({
  useAccess: () => toAccess({ permissions: mockPermissions, uiProfile: 'STANDARD', permissionsVersion: 'v1' }),
}))
vi.mock('@/api/workshop', () => ({
  useWorkshopOrder: (id: string) => ({ data: id ? { order_number: 'WO-2026-0006' } : undefined }),
}))
vi.mock('@/api/sales-orders', () => ({
  useSalesOrder: (id: string) => ({ data: id ? { order_number: 'SO-2026-4' } : undefined }),
}))

let mockOtherSite = false
vi.mock('./use-invoice-site', () => ({ useInvoiceSite: () => ({ isOtherSite: mockOtherSite }) }))

const invoice = {
  id: 'inv-1',
  customer_id: 'cust-1',
  customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Ada', last_name: 'Lovelace', phone: '+43 660 1234' },
  vehicle_id: 'veh-1',
  vehicle: { id: 'veh-1', make: 'VW', model: 'Golf', plate: 'W-12345A' },
  workshop_order_id: 'wo-1',
} as unknown as Invoice

function renderRows(value: Invoice) {
  render(
    <MemoryRouter>
      <InvoiceCustomerRow invoice={value} name="Ada Lovelace" />
      <InvoiceOriginOrderRow invoice={value} />
      <InvoiceVehicleRow invoice={value} />
    </MemoryRouter>,
  )
}

describe('invoice info links', () => {
  afterEach(() => {
    cleanup()
    mockPermissions = []
    mockOtherSite = false
  })

  it('links customer (with phone), workshop order and vehicle for members with read access', () => {
    mockPermissions = ['customer.read', 'workshop.order.read', 'vehicle.read']
    renderRows(invoice)
    expect(screen.getByRole('link', { name: 'Ada Lovelace · +43 660 1234' })).toHaveAttribute('href', '/customers/cust-1')
    expect(screen.getByRole('link', { name: 'WO-2026-0006' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.getByRole('link', { name: 'W-12345A · VW Golf' })).toHaveAttribute('href', '/vehicles/veh-1')
  })

  it('links the sales order when the invoice has no workshop order', () => {
    mockPermissions = ['sales.order.read']
    renderRows({ ...invoice, workshop_order_id: null, sales_order_id: 'so-1' })
    expect(screen.getByRole('link', { name: 'SO-2026-4' })).toHaveAttribute('href', '/sales-orders/so-1')
  })

  it('shows plain text without links when the member lacks read access', () => {
    renderRows(invoice)
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(screen.getByText('Ada Lovelace · +43 660 1234')).toBeInTheDocument()
    expect(screen.getByText('W-12345A · VW Golf')).toBeInTheDocument()
    expect(screen.queryByText('WO-2026-0006')).not.toBeInTheDocument()
  })

  it('renders nothing for vehicle and order when the invoice has none', () => {
    mockPermissions = ['customer.read']
    renderRows({ ...invoice, vehicle: null, vehicle_id: null, workshop_order_id: null })
    expect(screen.getAllByRole('link')).toHaveLength(1)
    expect(screen.queryByText('Fahrzeug')).not.toBeInTheDocument()
  })

  it('AUT-2848: at another site the order number comes with the invoice and no order read is made', () => {
    mockPermissions = ['workshop.order.read']
    mockOtherSite = true
    renderRows({ ...invoice, workshop_order: { order_number: 'WO-GRAZ-1' } } as Invoice)
    expect(screen.getByRole('link', { name: 'WO-GRAZ-1' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.queryByText('WO-2026-0006')).not.toBeInTheDocument()
  })
})
