import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchVehicleHistoryPage } from '@/api/vehicles'
import deCommon from '../../../../../locales/de/common.json'
import { deVehicles } from '@/test/de-vehicles'
import type { VehicleDetailResponse } from './vehicle-detail-model'
import { VehicleOrderTabs } from './VehicleOrderTabs'

vi.mock('@/api/legacy-documents', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/legacy-documents')>()),
  useLegacyDocuments: () => ({
    data: { pages: [{ data: [{ id: 'd1', doc_no: 'OLD-HUBER', doc_type: 'INVOICE', doc_date: '2019-09-30', customer_id: 'huber', gross_total: '555.00' }] }] },
    isPending: false,
    isError: false,
    hasNextPage: false,
  }),
}))
vi.mock('@/features/legacy-history/LegacyDocumentDialog', () => ({ LegacyDocumentDialog: () => null }))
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

describe('VehicleOrderTabs documents of other customers (AUT-3638)', () => {
  const huber = { id: 'huber', name: 'Johanna Huber', previous_owner: true, current_party: false }
  const leasing = { id: 'leasing', name: 'Leasing AG', previous_owner: false, current_party: true }
  const order = (id: string, customerId: string) => ({
    id,
    order_number: id.toUpperCase(),
    status: 'SCHEDULED',
    createdAt: '2026-04-01T09:00:00.000Z',
    customer_id: customerId,
    tasks: [{ line_items: [{ quantity: 1, unit_price: 111 }] }],
  })
  const handedOver = {
    id: 'vehicle-1',
    customer: { id: 'kombi' },
    other_customers: [huber, leasing],
    workshop_orders: [order('wo-huber', 'huber'), order('wo-kombi', 'kombi')],
    sales_orders: [{ id: 'so-1', order_number: 'SO-HUBER', status: 'DRAFT', total_amount: '222', createdAt: '2026-04-02T09:00:00.000Z', customer_id: 'huber' }],
    invoices: [
      { id: 'inv-h', invoice_number: 'RE-HUBER', status: 'PAID', date: '2026-04-01T00:00:00.000Z', total_gross: '333', customer_id: 'huber' },
      { id: 'inv-l', invoice_number: 'RE-LEASING', status: 'PAID', date: '2026-04-01T00:00:00.000Z', total_gross: '444', customer_id: 'leasing' },
    ],
  } as unknown as VehicleDetailResponse

  const renderTabs = (width: number, data = handedOver) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    render(
      <MemoryRouter>
        <VehicleOrderTabs vehicle={data} />
      </MemoryRouter>,
    )
  }
  const openTab = (name: string) => fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 })
  const rowOf = (name: RegExp) => screen.getByRole('link', { name }).closest('tr, li') as HTMLElement
  const reveal = () => fireEvent.click(screen.getByRole('button', { name: deVehicles.detail.documentCustomer.showAmounts }))

  it.each([1280, 375])('names the previous owner on active orders and holds the amount until a click (%i px)', (width) => {
    renderTabs(width)
    for (const [number, amount] of [[/WO-HUBER/, '111,00'], [/SO-HUBER/, '222,00']] as const) {
      expect(rowOf(number)).toHaveTextContent('Johanna Huber')
      expect(rowOf(number)).toHaveTextContent(deVehicles.detail.documentCustomer.previousOwner)
      expect(rowOf(number)).not.toHaveTextContent(amount)
    }
    expect(rowOf(/WO-KOMBI/)).toHaveTextContent('111,00')
    expect(rowOf(/WO-KOMBI/)).not.toHaveTextContent(deVehicles.detail.documentCustomer.previousOwner)

    reveal()

    expect(rowOf(/WO-HUBER/)).toHaveTextContent('111,00')
    expect(rowOf(/SO-HUBER/)).toHaveTextContent('222,00')
  })

  it.each([1280, 375])('marks invoices; a current payer keeps the amount (%i px)', (width) => {
    renderTabs(width)
    openTab(deVehicles.detail.tabs.invoiceHistory)

    expect(rowOf(/RE-HUBER/)).toHaveTextContent('Johanna Huber')
    expect(rowOf(/RE-HUBER/)).not.toHaveTextContent('333,00')
    expect(rowOf(/RE-LEASING/)).toHaveTextContent('Leasing AG')
    expect(rowOf(/RE-LEASING/)).toHaveTextContent(deVehicles.detail.documentCustomer.otherCustomer)
    expect(rowOf(/RE-LEASING/)).toHaveTextContent('444,00')

    reveal()

    expect(rowOf(/RE-HUBER/)).toHaveTextContent('333,00')
  })

  it('marks service orders and keeps the whole history listed', () => {
    renderTabs(1280)
    openTab(deVehicles.detail.tabs.serviceOrders)

    expect(rowOf(/WO-HUBER/)).toHaveTextContent(deVehicles.detail.documentCustomer.previousOwner)
    expect(rowOf(/WO-HUBER/)).toHaveTextContent('01.04.2026')
    expect(rowOf(/WO-KOMBI/)).toBeInTheDocument()
  })

  it('marks documents of the old system and holds the amount until a click', () => {
    renderTabs(1280)
    openTab(deCommon.legacyHistory.tab)
    const row = screen.getByRole('button', { name: /OLD-HUBER/ })
    expect(row).toHaveTextContent('Johanna Huber')
    expect(row).not.toHaveTextContent('555,00')

    reveal()

    expect(row).toHaveTextContent('555,00')
  })

  it('treats an unlisted other customer as not the holder', () => {
    renderTabs(1280, { ...handedOver, other_customers: undefined })

    expect(rowOf(/WO-HUBER/)).toHaveTextContent(deVehicles.detail.documentCustomer.otherCustomer)
    expect(rowOf(/WO-HUBER/)).not.toHaveTextContent('111,00')
  })

  it('shows no mark and no button when every document is the holder’s', () => {
    renderTabs(1280, { ...handedOver, customer: { id: 'huber' }, other_customers: [], sales_orders: [], workshop_orders: [order('wo-huber', 'huber')] } as unknown as VehicleDetailResponse)

    expect(screen.queryByTestId('vehicle-document-customer')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: deVehicles.detail.documentCustomer.showAmounts })).not.toBeInTheDocument()
    expect(rowOf(/WO-HUBER/)).toHaveTextContent('111,00')
  })
})
