import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as inventoryApi from '@/api/inventory'
import { resolvePartsPrices, type ResolvedPartsPrice } from '@/api/parts-pricing'
import type { InventoryItem } from '@/api/types'
import { useInvoicePartSearch } from './useInvoicePartSearch'

vi.mock('@/api/inventory')
vi.mock('@/api/parts-pricing', () => ({ resolvePartsPrices: vi.fn() }))

const part = {
  id: 'part-1',
  name: 'Bremsscheibe',
  sku: 'BS-1',
  price: 45,
  quantity_available: 3,
} as unknown as InventoryItem

const mockInventory = (data: unknown) =>
  vi
    .mocked(inventoryApi.useInventory)
    .mockReturnValue({ data } as unknown as ReturnType<typeof inventoryApi.useInventory>)

describe('useInvoicePartSearch', () => {
  beforeEach(() => {
    mockInventory({ data: [part] })
    vi.mocked(resolvePartsPrices).mockReset().mockResolvedValue([])
  })

  it("puts the customer's group price and discount on the picked line and says where it comes from", async () => {
    vi.mocked(resolvePartsPrices).mockResolvedValue([
      {
        catalog_item_id: 'part-1',
        unit_price: '50.00',
        discount_percent: '10',
        price_source: 'GROUP_RULE',
        price_group_code: 'WERK',
        rule_name: 'Alle Teile',
        below_cost: true,
        no_price: false,
      } as ResolvedPartsPrice,
    ])
    const updateItem = vi.fn()
    const { result } = renderHook(() =>
      useInvoicePartSearch(updateItem, [{ quantity: 1, catalog_item_id: 'part-1' }], 19, 'customer-1'),
    )

    act(() => result.current.openPartSearch(0))
    await act(async () => result.current.handleSelectPart(part))

    expect(resolvePartsPrices).toHaveBeenCalledWith({ customer_id: 'customer-1', part_ids: ['part-1'] })
    expect(updateItem).toHaveBeenLastCalledWith(0, {
      unit_price: 50,
      price_source: 'GROUP_RULE',
      line_discount_type: 'PERCENTAGE',
      line_discount_value: 10,
      price_note: { groupCode: 'WERK', ruleName: 'Alle Teile', belowCost: true, noPrice: false },
    })
  })

  it('offers the parts the inventory returned', () => {
    const { result } = renderHook(() => useInvoicePartSearch(vi.fn(), [], 19, 'customer-1'))

    expect(result.current.inventoryItems).toEqual([part])
  })

  it('offers no parts while the inventory has no data', () => {
    mockInventory(undefined)

    const { result } = renderHook(() => useInvoicePartSearch(vi.fn(), [], 19, 'customer-1'))

    expect(result.current.inventoryItems).toEqual([])
  })

  it('searches the inventory with the text the user typed', () => {
    const { result } = renderHook(() => useInvoicePartSearch(vi.fn(), [], 19, 'customer-1'))

    act(() => {
      result.current.setInventorySearch('brake')
    })

    expect(inventoryApi.useInventory).toHaveBeenLastCalledWith({ search: 'brake', pageSize: 10 })
  })

  it('fills the line it was opened for with the picked part and closes the dialog', () => {
    const updateItem = vi.fn()
    const { result } = renderHook(() => useInvoicePartSearch(updateItem, [{ quantity: 1 }, { quantity: 4 }], 19, 'customer-1'))

    act(() => {
      result.current.openPartSearch(1)
    })
    expect(result.current.partSearchOpen).toBe(true)

    act(() => {
      result.current.handleSelectPart(part)
    })

    expect(updateItem).toHaveBeenCalledWith(1, {
      catalog_item_id: 'part-1',
      sku: 'BS-1',
      description: 'Bremsscheibe',
      unit_price: 45,
      price_source: 'COMMON_PRICE',
      price_note: undefined,
      tax_rate: 19,
    })
    expect(result.current.partSearchOpen).toBe(false)
  })

  it('closes the dialog and touches no line when a part is picked with no line opened', () => {
    const updateItem = vi.fn()
    const { result } = renderHook(() => useInvoicePartSearch(updateItem, [], 19, 'customer-1'))

    act(() => {
      result.current.setPartSearchOpen(true)
    })
    act(() => {
      result.current.handleSelectPart(part)
    })

    expect(updateItem).not.toHaveBeenCalled()
    expect(result.current.partSearchOpen).toBe(false)
  })

  it.each([-2, 0, Number.NaN])('resets an invalid line quantity of %s to 1 when a part is picked', (quantity) => {
    const updateItem = vi.fn()
    const { result } = renderHook(() => useInvoicePartSearch(updateItem, [{ quantity }], 19, 'customer-1'))

    act(() => {
      result.current.openPartSearch(0)
    })
    act(() => {
      result.current.handleSelectPart(part)
    })

    expect(updateItem).toHaveBeenCalledWith(0, expect.objectContaining({ catalog_item_id: 'part-1', quantity: 1 }))
  })

  it('keeps a valid line quantity when a part is picked', () => {
    const updateItem = vi.fn()
    const { result } = renderHook(() => useInvoicePartSearch(updateItem, [{ quantity: 3 }], 19, 'customer-1'))

    act(() => {
      result.current.openPartSearch(0)
    })
    act(() => {
      result.current.handleSelectPart(part)
    })

    expect(updateItem.mock.calls[0][1]).not.toHaveProperty('quantity')
  })
})
