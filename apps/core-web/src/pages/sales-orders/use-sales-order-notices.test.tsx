import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as inventoryApi from '@/api/inventory'
import type { CounterOrderStatus } from '@/api/counter-parts'
import type { SalesOrder } from '@/api/types'
import { accessForRole } from '@/access/test-access'
import { DocumentNotices } from '@/components/document/DocumentNotices'
import { deCommon } from '@/test/de-common'
import { deSales } from '@/test/de-sales'
import { useSalesOrderNotices } from './use-sales-order-notices'
import { useSalesOrderSupply } from './useSalesOrderSupply'

const mocks = vi.hoisted(() => ({ role: 'ADMIN' as 'ADMIN' | 'TECH', counter: undefined as unknown, failed: false, retry: vi.fn() }))
vi.mock('@/api/inventory')
vi.mock('@/api/counter-parts', () => ({ useCounterStatus: () => ({ data: mocks.counter, isError: mocks.failed, refetch: mocks.retry }) }))
vi.mock('@/api/useLegacyOpenItems', () => ({ useLegacyOpenItemOverdueFlag: () => ({ data: undefined }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(mocks.role) }))

const line = (id: string, quantity: string) => ({
  id,
  catalog_item_id: 'part-1',
  catalog_item: { sku: 'OF-1025-VAL' },
  description: 'Ölfilter',
  quantity,
  picked_quantity: '0',
})

const order = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'so-1',
    status: 'CONFIRMED',
    site_id: 'site-1',
    customer: { id: 'cust-1', block_level: 'NONE' },
    bill_to_customer: null,
    items: [line('a', '60'), line('b', '40')],
    ...overrides,
  }) as unknown as SalesOrder

const stockHook = () => vi.mocked(inventoryApi.useInventoryStockAtSite)
type StockRow = { catalog_item_id: string; quantity_available: number; sales_holds?: Array<{ order_id: string; order_number: string; quantity: number }> }
const answer = (data: StockRow[]) =>
  stockHook().mockReturnValue({ data } as ReturnType<typeof inventoryApi.useInventoryStockAtSite>)

function Page({ value }: { value: SalesOrder }) {
  const supply = useSalesOrderSupply(value)
  return (
    <div data-supply={supply.supply.kind} data-testid="page">
      <DocumentNotices notices={useSalesOrderNotices(value, supply)} />
    </div>
  )
}
const show = (value: SalesOrder) =>
  render(
    <MemoryRouter>
      <Page value={value} />
    </MemoryRouter>,
  )
const shortages = () => screen.queryAllByTestId('sales-order-shortage')

describe('SalesOrderNotices: missing parts (AUT-3359, AUT-4741)', () => {
  beforeEach(() => {
    mocks.role = 'ADMIN'
    mocks.counter = { lines: [] }
    mocks.failed = false
    mocks.retry.mockReset()
    stockHook().mockReset()
    answer([{ catalog_item_id: 'part-1', quantity_available: 22 }])
  })
  afterEach(cleanup)

  it.each(['DRAFT', 'CONFIRMED'])('%s: names the short part once with the summed need, asking the order site', (status) => {
    show(order({ status }))
    expect(shortages()).toHaveLength(1)
    expect(shortages()[0]).toHaveTextContent('OF-1025-VAL · Ölfilter: 100 benötigt, 22 verfügbar')
    expect(stockHook()).toHaveBeenCalledWith('site-1', ['part-1', 'part-1'], true)
  })

  it('names the other order that holds the last part, not the order itself', () => {
    answer([
      {
        catalog_item_id: 'part-1',
        quantity_available: 0,
        sales_holds: [
          { order_id: 'so-2', order_number: 'SO-2026-1002', quantity: 1 },
          { order_id: 'so-1', order_number: 'SO-2026-1001', quantity: 4 },
        ],
      },
    ])
    show(order())
    expect(shortages()[0]).toHaveTextContent('0 verfügbar, 1 reserviert für SO-2026-1002')
    expect(shortages()[0]).not.toHaveTextContent('SO-2026-1001')
  })

  it('counts what this order has reserved as available to it', () => {
    answer([{ catalog_item_id: 'part-1', quantity_available: 0 }])
    const items = [line('a', '60'), line('b', '40')].map((item) => ({ ...item, reserved_quantity: item.quantity }))
    show(order({ items }))
    expect(shortages()).toEqual([])
  })

  it('shows nothing when the stock covers the order', () => {
    answer([{ catalog_item_id: 'part-1', quantity_available: 100 }])
    show(order())
    expect(screen.getByTestId('page')).toBeEmptyDOMElement()
  })

  it('shows nothing when a supplier order brings the rest', () => {
    const lines = [{ salesOrderItemId: 'a', state: 'ORDERED', onOrderQuantity: '78' }]
    mocks.counter = { lines } as unknown as CounterOrderStatus
    show(order())
    expect(shortages()).toEqual([])
  })

  it('says nothing about missing parts while the supplier orders are loading', () => {
    mocks.counter = undefined
    show(order())
    expect(screen.getByTestId('page')).toBeEmptyDOMElement()
    expect(screen.getByTestId('page')).toHaveAttribute('data-supply', 'loading')
  })

  it('says that the parts status is not loaded instead of "missing", and loads it again', () => {
    mocks.counter = undefined
    mocks.failed = true
    show(order())
    expect(shortages()).toEqual([])
    expect(screen.getByTestId('page')).toHaveAttribute('data-supply', 'unknown')
    expect(screen.getByRole('status')).toHaveTextContent(deSales.orders.detail.next.reason.supplyUnknown)
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.retry }))
    expect(mocks.retry).toHaveBeenCalledTimes(1)
  })

  it('does not mention a failed parts status when everything is set aside', () => {
    mocks.counter = undefined
    mocks.failed = true
    show(order({ items: [{ ...line('a', '2'), picked_quantity: '2' }] }))
    expect(screen.getByTestId('page')).toBeEmptyDOMElement()
    expect(screen.getByTestId('page')).toHaveAttribute('data-supply', 'available')
  })

  it.each(['INVOICED', 'CANCELLED'])('%s: shows no warning, nothing is left to supply', (status) => {
    show(order({ status }))
    expect(shortages()).toEqual([])
  })

  it('does not request stock without the stock.read permission', () => {
    mocks.role = 'TECH'
    answer([])
    show(order())
    expect(stockHook()).toHaveBeenCalledWith('site-1', ['part-1', 'part-1'], false)
    expect(shortages()).toEqual([])
  })
})

describe('SalesOrderNotices: one line (AUT-4741)', () => {
  beforeEach(() => {
    mocks.role = 'ADMIN'
    mocks.counter = { lines: [] }
    mocks.failed = false
    mocks.retry.mockReset()
    answer([{ catalog_item_id: 'part-1', quantity_available: 0 }])
  })
  afterEach(cleanup)

  it('says why and when a cancelled order ended', () => {
    show(order({ status: 'CANCELLED', cancel_reason: 'Kunde hat abgesagt', cancelled_at: '2026-10-02T10:00:00.000Z' }))
    const notice = screen.getByTestId('sales-order-cancelled-card')
    expect(notice).toHaveTextContent('Kunde hat abgesagt')
    expect(notice).toHaveTextContent('02.10.2026')
  })

  it('says in the UI language that a cancelled order came back completely (AUT-4534)', () => {
    show(
      order({
        status: 'CANCELLED',
        cancel_reason: 'stored reason',
        cancelled_at: '2026-10-02T10:00:00.000Z',
        delivery: { id: 'd-1', delivery_number: 'LS-2026-000001' },
      }),
    )
    const notice = screen.getByTestId('sales-order-cancelled-card')
    expect(notice).toHaveTextContent(`${deSales.orders.detail.cancel.fullyReturned} · 02.10.2026`)
    expect(notice).not.toHaveTextContent('stored reason')
  })

  it('shows the most serious notice and opens the others with "+n"', () => {
    const payer = { id: 'cust-2', type: 'COMPANY', company_name: 'Leitner Bau GmbH', block_level: 'INVOICING', block_reason: 'Mahnstufe 3' }
    show(order({ customer: { id: 'cust-1', block_level: 'ALL', block_reason: 'Offene Rechnungen' }, bill_to_customer: payer }))

    expect(screen.getByTestId('document-notices')).toHaveTextContent('Offene Rechnungen')
    expect(screen.queryByText(/Mahnstufe 3/)).not.toBeInTheDocument()
    expect(shortages()).toEqual([])

    const more = screen.getByRole('button', { name: deCommon.documentNotices.more_other.replace('{{count}}', '2') })
    expect(more).toHaveTextContent('+2')
    fireEvent.click(more)
    expect(screen.getByText(/Mahnstufe 3/)).toHaveTextContent(`${deSales.orders.detail.billTo.blocked}: Mahnstufe 3`)
    expect(shortages()).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: deCommon.documentNotices.less }))
    expect(shortages()).toEqual([])
  })
})
