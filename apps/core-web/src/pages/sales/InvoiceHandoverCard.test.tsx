import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { accessForRole } from '@/access/test-access'
import type { Invoice } from '@/api/types'
import { useWorkshopOrder } from '@/api/workshop'
import { useCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { InvoiceHandoverCard } from './InvoiceHandoverCard'

vi.mock('@/api/workshop', () => ({ useWorkshopOrder: vi.fn() }))
let role: 'SALES' | 'TECH' = 'SALES'
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))
let mockOtherSite = false
vi.mock('./use-invoice-site', () => ({ useInvoiceSite: () => ({ isOtherSite: mockOtherSite }) }))

const paid = { id: 'inv-1', status: 'PAID', workshop_order_id: 'wo-1' } as Invoice
const order = { id: 'wo-1', order_number: 'WO-2026-0066', status: 'INVOICED', vehicle_handed_over_at: null }

function mockOrder(data: unknown) {
  vi.mocked(useWorkshopOrder).mockImplementation((id) => ({ data: id ? data : undefined }) as never)
}

function Location() {
  const location = useLocation()
  return <div>{`${location.pathname}${location.search}`}</div>
}

function Palette() {
  const actions = useCurrentRecordActions({ entity: 'invoice', id: 'inv-1' })
  return <ul>{actions.map((action) => <li key={action.id}>{action.id}</li>)}</ul>
}

function renderCard(invoice: Invoice = paid) {
  render(
    <MemoryRouter initialEntries={['/sales/invoices/inv-1']}>
      <Routes>
        <Route path="/sales/invoices/:id" element={<><InvoiceHandoverCard invoice={invoice} /><Palette /></>} />
        <Route path="/workshop/orders/:id" element={<Location />} />
      </Routes>
    </MemoryRouter>,
  )
}

const button = () => screen.queryByRole('button', { name: 'Fahrzeug übergeben' })

afterEach(() => {
  cleanup()
  role = 'SALES'
  mockOtherSite = false
  vi.mocked(useWorkshopOrder).mockReset()
})

describe('InvoiceHandoverCard (AUT-3325)', () => {
  it('offers the handover on a paid invoice, also in Cmd+K, and opens the order with the action', () => {
    mockOrder(order)
    renderCard()
    expect(screen.getByText('WO-2026-0066')).toBeInTheDocument()
    expect(screen.getByText('workOrder.vehicleHandover')).toBeInTheDocument()
    fireEvent.click(button()!)
    expect(screen.getByText('/workshop/orders/wo-1?action=workOrder.vehicleHandover')).toBeInTheDocument()
  })

  it.each([
    ['the invoice is not paid', { ...paid, status: 'ISSUED' } as Invoice, order],
    ['the invoice has no workshop order', { ...paid, workshop_order_id: null } as Invoice, order],
    ['the vehicle was handed over', paid, { ...order, vehicle_handed_over_at: '2026-12-14T18:22:00.000Z' }],
    ['the order could not be read', paid, undefined],
  ])('offers nothing when %s', (_case, invoice, data) => {
    mockOrder(data)
    renderCard(invoice)
    expect(button()).toBeNull()
    expect(screen.queryByText('workOrder.vehicleHandover')).toBeNull()
  })

  it('offers nothing to TECH', () => {
    role = 'TECH'
    mockOrder(order)
    renderCard()
    expect(button()).toBeNull()
    expect(screen.queryByText('workOrder.vehicleHandover')).toBeNull()
  })

  it('reads no order at another site', () => {
    mockOtherSite = true
    mockOrder(order)
    renderCard()
    expect(button()).toBeNull()
    expect(useWorkshopOrder).toHaveBeenCalledWith('')
  })
})
