import { act, renderHook, waitFor } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as salesOrdersApi from '@/api/sales-orders'
import type { SalesOrderForm } from './sales-order-form'
import { useSalesOrderDraft } from './useSalesOrderDraft'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/api/sales-orders', () => ({
  useCreateSalesOrder: vi.fn(),
  useUpdateSalesOrder: vi.fn(),
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

const toPayload = (data: SalesOrderForm) => ({
  customer_id: data.customer_id,
  notes: data.notes,
  items: data.items.map(({ order_item_id, ...item }) => ({
    ...item,
    ...(order_item_id ? { id: order_item_id } : {}),
  })),
})

const row = { catalog_item_id: 'c1', description: 'Filter', quantity: 1, unit_price: 10, tax_rate: 20 }

describe('useSalesOrderDraft', () => {
  beforeEach(() => vi.clearAllMocks())
  afterEach(() => vi.useRealTimers())

  it('still saves an edit made while the first save was in flight', async () => {
    let resolveCreate: (v: unknown) => void = () => undefined
    const create = vi.fn().mockReturnValue(new Promise((r) => (resolveCreate = r)))
    const update = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: create })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: update })

    const { result } = renderHook(() => {
      const form = useForm<SalesOrderForm>({
        defaultValues: { customer_id: 'cust-1', notes: '', items: [row] },
      })
      void form.formState.isDirty
      useSalesOrderDraft(form, toPayload)
      return form
    })

    act(() => {
      result.current.setValue('notes', 'a', { shouldDirty: true })
    })
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1), { timeout: 3000 })

    // Edit the quantity while the create request is still pending.
    act(() => {
      result.current.setValue('items.0.quantity', 5, { shouldDirty: true })
    })
    await act(async () => {
      resolveCreate({ id: 'so-1', items: [{ id: 'line-1' }] })
    })

    await waitFor(() => expect(update).toHaveBeenCalledTimes(1), { timeout: 3000 })
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'so-1',
        data: expect.objectContaining({
          items: [expect.objectContaining({ id: 'line-1', quantity: 5 })],
        }),
      }),
    )
  })
})
