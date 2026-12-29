import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { SalesOrder } from '@/api/types'
import { stateOfLine } from './sales-order-supply-context'
import { useSalesOrderSupply } from './useSalesOrderSupply'

const api = vi.hoisted(() => ({ stock: {} as Record<string, unknown> }))

vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/api/auth-session', () => ({ useAuthSession: () => ({ data: undefined }) }))
vi.mock('@/api/inventory', () => ({ useInventoryStockAtSite: () => ({ refetch: vi.fn(), ...api.stock }) }))
vi.mock('@/api/counter-parts', () => ({
  useCounterStatus: () => ({ data: { lines: [] }, isError: false, refetch: vi.fn() }),
}))

const item = (id: string) => ({ id, catalog_item_id: `part-${id}`, quantity: 2, picked_quantity: 0 })
const order = { id: 'so-1', status: 'CONFIRMED', site_id: 'site-1', items: [item('old'), item('new')] } as unknown as SalesOrder
const figure = (id: string, quantity: number) => ({ catalog_item_id: `part-${id}`, quantity_available: quantity, sales_holds: [] })
const stateOf = (id: string, supply: ReturnType<typeof useSalesOrderSupply>) =>
  stateOfLine({ id, catalogItemId: `part-${id}`, hasPart: true, quantity: 2, picked: 0 }, undefined, supply.lines, null).kind

describe('useSalesOrderSupply (AUT-4741)', () => {
  it('WHEN a part was just added THEN the order waits for its stock and the other lines keep their state', () => {
    api.stock = { data: [figure('old', 5)], isLoading: false, isError: false, isPlaceholderData: true }
    const { result, rerender } = renderHook(() => useSalesOrderSupply(order))
    expect(result.current.supply).toEqual({ kind: 'loading' })
    expect(result.current.retry).toBeNull()
    expect(stateOf('new', result.current)).toBe('unknown')
    expect(stateOf('old', result.current)).toBe('waiting')

    api.stock = { data: [figure('old', 5), figure('new', 0)], isLoading: false, isError: false, isPlaceholderData: false }
    rerender()
    expect(result.current.supply).toEqual({ kind: 'missing' })
    expect(result.current.missing.map(({ item: { id } }) => id)).toEqual(['new'])
  })
})
