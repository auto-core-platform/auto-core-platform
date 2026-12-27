import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchVehicleHistoryPage } from '@/api/vehicles'
import { deVehicles } from '@/test/de-vehicles'
import type { VehicleDetailResponse } from './vehicle-detail-model'
import { VehicleOrderTabs } from './VehicleOrderTabs'

vi.mock('@/api/vehicles', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/vehicles')>()),
  fetchVehicleHistoryPage: vi.fn(),
}))

const originalInnerWidth = window.innerWidth

afterEach(() => {
  cleanup()
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: originalInnerWidth })
})

// AUT-1118 closed fixture: WO-2026-0074, created 30.11.2026, scheduled 01.12.2026 08:00 Vienna.
const vehicle = {
  id: 'vehicle-1',
  workshop_orders: [
    {
      id: 'wo-74',
      order_number: 'WO-2026-0074',
      status: 'SCHEDULED',
      createdAt: '2026-11-30T09:00:00.000Z',
      scheduled_start_at: '2026-12-01T07:00:00.000Z',
      tasks: [],
    },
  ],
  sales_orders: [],
  invoices: [],
} as unknown as VehicleDetailResponse

describe('VehicleOrderTabs mobile cards', () => {
  it('names appointment and creation date in the active-orders card at 375 px', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 375 })
    render(
      <MemoryRouter>
        <VehicleOrderTabs vehicle={vehicle} />
      </MemoryRouter>,
    )

    expect(
      screen.getByText(`${deVehicles.detail.orderTypes.service} · Termin 01.12.2026 · Angelegt 30.11.2026`),
    ).toBeInTheDocument()
  })
})

describe('VehicleOrderTabs order links', () => {
  const renderTabs = (width: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    render(
      <MemoryRouter>
        <VehicleOrderTabs vehicle={vehicle} />
      </MemoryRouter>,
    )
  }

  it('renders the order number as a real focusable link on desktop', () => {
    renderTabs(1280)
    const link = screen.getByRole('link', { name: /WO-2026-0074/ })
    expect(link).toHaveAttribute('href', '/workshop/orders/wo-74')
    expect(screen.queryByRole('button', { name: /WO-2026-0074/ })).not.toBeInTheDocument()
  })

  it('renders the order number as a real link in the 375 px card list', () => {
    renderTabs(375)
    expect(screen.getByRole('link', { name: /WO-2026-0074/ })).toHaveAttribute('href', '/workshop/orders/wo-74')
  })
})

describe('VehicleOrderTabs history (AUT-3635)', () => {
  const invoice = (n: number) => ({ id: `inv-${n}`, invoice_number: `RE-${n}`, status: 'PAID', date: '2026-04-01T00:00:00.000Z', total_gross: '1' })
  const meta = { page: 1, pageSize: 20, totalCount: 2, pageCount: 2, hasMore: true }
  const withHistory = { ...vehicle, invoices: [invoice(1)], invoices_meta: meta, workshop_orders_meta: { ...meta, totalCount: 1 } } as unknown as VehicleDetailResponse

  const openInvoices = async (data: VehicleDetailResponse) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
    render(
      <MemoryRouter>
        <VehicleOrderTabs vehicle={data} />
      </MemoryRouter>,
    )
    fireEvent.mouseDown(screen.getByRole('tab', { name: deVehicles.detail.tabs.invoiceHistory }), { button: 0 })
  }

  it('names the total and loads older invoices', async () => {
    vi.mocked(fetchVehicleHistoryPage).mockResolvedValue({ invoices: [invoice(2)] })
    await openInvoices(withHistory)
    expect(screen.getByTestId('vehicle-invoices-count')).toHaveTextContent('1 von 2 Rechnungen')

    fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.history.loadMore }))

    expect(await screen.findByRole('link', { name: /RE-2/ })).toBeInTheDocument()
    expect(screen.getByTestId('vehicle-invoices-count')).toHaveTextContent('2 von 2 Rechnungen')
    expect(screen.queryByRole('button', { name: deVehicles.detail.history.loadMore })).not.toBeInTheDocument()
    expect(fetchVehicleHistoryPage).toHaveBeenCalledWith('vehicle-1', 2)
  })

  it('shows an error and keeps the button when loading fails', async () => {
    vi.mocked(fetchVehicleHistoryPage).mockRejectedValue(new Error('offline'))
    await openInvoices(withHistory)

    fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.history.loadMore }))

    expect(await screen.findByRole('alert')).toHaveTextContent(deVehicles.detail.history.invoicesLoadFailed)
    expect(screen.getByRole('button', { name: deVehicles.detail.history.loadMore })).toBeEnabled()
  })

  it('shows no counter and no button without invoices', async () => {
    await openInvoices(vehicle)
    expect(screen.getByText(deVehicles.detail.tables.noInvoices)).toBeInTheDocument()
    expect(screen.queryByTestId('vehicle-invoices-count')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deVehicles.detail.history.loadMore })).not.toBeInTheDocument()
  })
})

describe('VehicleOrderTabs work history (AUT-3637)', () => {
  const orders = [
    {
      id: 'wo-1',
      order_number: 'WO-2026-0001',
      status: 'COMPLETED',
      createdAt: '2026-11-30T09:00:00.000Z',
      scheduled_start_at: '2026-12-01T07:00:00.000Z',
      odometer: 45000,
      reported_issue: 'Quietschen beim Anfahren',
      tasks: [{ title: 'Ölservice' }, { title: 'Bremsbeläge vorne' }],
    },
    {
      id: 'wo-2',
      order_number: 'WO-2026-0002',
      status: 'COMPLETED',
      createdAt: '2026-10-01T09:00:00.000Z',
      tasks: [{ title: 'Jahresservice', line_items: [{ description: 'Bremsflüssigkeit DOT4', quantity: '1', unit_price: '12' }] }],
    },
    { id: 'wo-3', order_number: 'WO-2026-0003', status: 'COMPLETED', createdAt: '2026-09-01T09:00:00.000Z', tasks: [] },
  ]
  const meta = { page: 1, pageSize: 20, totalCount: 3, pageCount: 1, hasMore: false }

  const openService = (width: number, totalCount = 3, workshopOrders: unknown[] = orders) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    render(
      <MemoryRouter>
        <VehicleOrderTabs
          vehicle={{ ...vehicle, workshop_orders: workshopOrders, workshop_orders_meta: { ...meta, totalCount } } as unknown as VehicleDetailResponse}
        />
      </MemoryRouter>,
    )
    fireEvent.mouseDown(screen.getByRole('tab', { name: deVehicles.detail.tabs.serviceOrders }), { button: 0 })
  }
  const search = (value: string) =>
    fireEvent.change(screen.getByRole('searchbox', { name: deVehicles.detail.work.search }), { target: { value } })
  const orderLink = (n: number) => screen.queryByRole('link', { name: new RegExp(`WO-2026-000${n}`) })

  it.each([375, 1280])('shows work, concern, mileage and named dates per order at %i px', (width) => {
    openService(width)

    expect(screen.getByText('Ölservice, Bremsbeläge vorne')).toBeInTheDocument()
    expect(screen.getByText('Anliegen: Quietschen beim Anfahren')).toBeInTheDocument()
    expect(screen.getByText('45.000 km')).toBeInTheDocument()
    if (width === 375) {
      expect(screen.getByText('Termin 01.12.2026 · Angelegt 30.11.2026')).toBeInTheDocument()
      expect(screen.getByText('Angelegt 01.10.2026')).toBeInTheDocument()
    } else {
      expect(screen.getByRole('columnheader', { name: deVehicles.detail.tables.createdAt })).toBeInTheDocument()
      expect(screen.getByRole('columnheader', { name: deVehicles.detail.tables.scheduledAt })).toBeInTheDocument()
      expect(screen.getByRole('cell', { name: '01.12.2026' })).toBeInTheDocument()
    }
  })

  it('finds "Bremse" in task titles and positions and names the matched position', () => {
    openService(1280)

    search('Bremse')

    expect(orderLink(1)).toBeInTheDocument()
    expect(orderLink(2)).toBeInTheDocument()
    expect(orderLink(3)).not.toBeInTheDocument()
    expect(screen.getByText('Position: Bremsflüssigkeit DOT4')).toBeInTheDocument()
  })

  it('says when nothing matches', () => {
    openService(375)
    search('Kupplung')
    expect(screen.getByText(deVehicles.detail.work.noMatches)).toBeInTheDocument()
  })

  it('limits the empty result to loaded orders while older ones are missing', () => {
    openService(375, 27)
    search('Kupplung')
    expect(screen.getByText(deVehicles.detail.work.noMatchesLoaded)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: deVehicles.detail.history.loadMore })).toBeInTheDocument()
  })

  it('shows no search field without orders', () => {
    openService(375, 0, [])
    expect(screen.getByText(deVehicles.detail.tables.noServiceOrders)).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument()
  })
})
