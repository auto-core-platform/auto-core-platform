import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { toAccess } from '@/access/access'
import type { Invoice } from '@/api/types'
import { RecordPage } from '@/components/page/RecordPage'
import { useInvoiceFacts } from './use-invoice-facts'
import { useInvoiceLines } from './use-invoice-lines'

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
  items: [],
  due_date: '2099-01-05T00:00:00.000Z',
} as unknown as Invoice

function Page({ value }: { value: Invoice }) {
  const { order } = useInvoiceLines(value)
  const facts = useInvoiceFacts(value, order?.order_number)
  return <RecordPage back={{ to: '/', label: 'Zurück' }} title="RE-1" facts={facts}>{null}</RecordPage>
}

function renderFacts(value: Invoice) {
  render(<MemoryRouter><Page value={value} /></MemoryRouter>)
}

/** The links of the facts, without the way back in the title line. */
const factLinks = () => screen.queryAllByRole('link').filter((link) => link.getAttribute('href') !== '/')

describe('invoice facts', () => {
  afterEach(() => {
    cleanup()
    mockPermissions = []
    mockOtherSite = false
  })

  it('links customer, workshop order and vehicle for members with read access', () => {
    mockPermissions = ['customer.read', 'workshop.order.read', 'vehicle.read']
    renderFacts(invoice)
    expect(screen.getByRole('link', { name: 'Ada Lovelace' })).toHaveAttribute('href', '/customers/cust-1')
    expect(screen.getByTestId('document-facts')).toHaveTextContent('Ada Lovelace · +43 660 1234')
    expect(screen.getByRole('link', { name: 'WO-2026-0006' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.getByRole('link', { name: 'W-12345A · VW Golf' })).toHaveAttribute('href', '/vehicles/veh-1')
  })

  it('links the sales order when the invoice has no workshop order', () => {
    mockPermissions = ['sales.order.read']
    renderFacts({ ...invoice, workshop_order_id: null, sales_order_id: 'so-1' })
    expect(screen.getByRole('link', { name: 'SO-2026-4' })).toHaveAttribute('href', '/sales-orders/so-1')
  })

  it('shows plain text without links when the member lacks read access', () => {
    renderFacts(invoice)
    expect(factLinks()).toHaveLength(0)
    expect(screen.getByTestId('document-facts')).toHaveTextContent('Ada Lovelace · +43 660 1234')
    expect(screen.getByText('W-12345A · VW Golf')).toBeInTheDocument()
    expect(screen.queryByText('WO-2026-0006')).not.toBeInTheDocument()
  })

  it('renders nothing for vehicle and order when the invoice has none', () => {
    mockPermissions = ['customer.read']
    renderFacts({ ...invoice, vehicle: null, vehicle_id: null, workshop_order_id: null })
    expect(factLinks()).toHaveLength(1)
    expect(screen.queryByText('Fahrzeug')).not.toBeInTheDocument()
  })

  it.each([
    ['money is open', { status: 'ISSUED', outstanding_amount: '120.00' }, ['Kunde', 'Fällig am']],
    ['it is paid', { status: 'PAID', outstanding_amount: '0.00' }, ['Kunde', 'Fahrzeug']],
    ['it is a draft', { status: 'DRAFT', outstanding_amount: '120.00' }, ['Kunde', 'Fahrzeug']],
  ])('AUT-4781: on a phone WHEN %s THEN two facts stay, the others open with "Mehr"', (_case, state, shown) => {
    vi.stubGlobal('innerWidth', 390)
    mockPermissions = ['workshop.order.read']
    renderFacts({ ...invoice, ...state } as Invoice)
    const facts = within(screen.getByTestId('document-facts'))
    const labels = () => facts.getAllByRole('term').map((term) => term.textContent)
    expect(labels()).toEqual(shown)
    fireEvent.click(facts.getByRole('button', { name: 'Mehr' }))
    expect(labels()).toEqual(['Kunde', 'Fahrzeug', 'Auftrag', 'Fällig am'])
    expect(facts.getByText('+43 660 1234')).toBeInTheDocument()
    vi.unstubAllGlobals()
  })

  it('AUT-2848: at another site the order number comes with the invoice and no order read is made', () => {
    mockPermissions = ['workshop.order.read']
    mockOtherSite = true
    renderFacts({ ...invoice, workshop_order: { order_number: 'WO-GRAZ-1' } } as Invoice)
    expect(screen.getByRole('link', { name: 'WO-GRAZ-1' })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect(screen.queryByText('WO-2026-0006')).not.toBeInTheDocument()
  })
})
