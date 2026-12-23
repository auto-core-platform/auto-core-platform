import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SalesOrderShortageAlert } from './SalesOrderShortageAlert'
import { SalesOrderItemsCard } from './sales-order-detail-sections'
import * as inventoryApi from '@/api/inventory'
import { accessForRole } from '@/access/test-access'
import type { SalesOrder } from '@/api/types'

let role: 'ADMIN' | 'TECH' = 'ADMIN'
vi.mock('@/api/inventory')
vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole(role) }))

const line = (id: string, quantity: string) => ({
  id,
  catalog_item_id: 'part-1',
  catalog_item: { sku: 'OF-1025-VAL' },
  description: 'Ölfilter',
  quantity,
  picked_quantity: '0',
})

const order = (status: string) =>
  ({ id: 'so-1', status, site_id: 'site-1', items: [line('a', '60'), line('b', '40')] }) as unknown as SalesOrder

const stockHook = () => vi.mocked(inventoryApi.useInventoryStockAtSite)
const answer = (data: Array<{ catalog_item_id: string; quantity_available: number }>) =>
  stockHook().mockReturnValue({ data } as ReturnType<typeof inventoryApi.useInventoryStockAtSite>)

describe('SalesOrderShortageAlert', () => {
  beforeEach(() => {
    role = 'ADMIN'
    stockHook().mockReset()
    answer([{ catalog_item_id: 'part-1', quantity_available: 22 }])
  })
  afterEach(cleanup)

  it.each(['DRAFT', 'CONFIRMED'])('%s: names the short part once with the summed need, asking the order site', (status) => {
    render(<SalesOrderShortageAlert order={order(status)} />)
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByRole('listitem')).toHaveTextContent('OF-1025-VAL · Ölfilter: 100 benötigt, 22 verfügbar')
    expect(stockHook()).toHaveBeenCalledWith('site-1', ['part-1', 'part-1'], true)
  })

  it('shows nothing when the stock covers the order', () => {
    answer([{ catalog_item_id: 'part-1', quantity_available: 100 }])
    render(<SalesOrderShortageAlert order={order('CONFIRMED')} />)
    expect(screen.queryByTestId('sales-order-shortage')).not.toBeInTheDocument()
  })

  it.each(['INVOICED', 'CANCELLED'])('%s: shows no warning, nothing is left to supply', (status) => {
    render(<SalesOrderShortageAlert order={order(status)} />)
    expect(screen.queryByTestId('sales-order-shortage')).not.toBeInTheDocument()
  })

  it.each([
    ['CONFIRMED', 2],
    ['INVOICED', 0],
    ['CANCELLED', 0],
  ])('%s: the read-only lines carry %i stock texts', (status, texts) => {
    const { container } = render(<SalesOrderItemsCard order={order(status)} />)
    expect(container.querySelectorAll('[data-stock-state]')).toHaveLength(texts)
  })

  it('does not request stock without the stock.read permission', () => {
    role = 'TECH'
    answer([])
    render(<SalesOrderShortageAlert order={order('CONFIRMED')} />)
    expect(stockHook()).toHaveBeenCalledWith('site-1', ['part-1', 'part-1'], false)
    expect(screen.queryByTestId('sales-order-shortage')).not.toBeInTheDocument()
  })
})
