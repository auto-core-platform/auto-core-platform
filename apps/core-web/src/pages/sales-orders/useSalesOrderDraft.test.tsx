import { act, renderHook, waitFor } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as salesOrdersApi from '@/api/sales-orders'
import { createHttpError } from '@/lib/error-utils'
import type { SalesOrderForm } from './sales-order-form'
import { toSalesOrderPayload } from './SalesOrderCreate'
import { useSalesOrderDraft } from './useSalesOrderDraft'

vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }))
vi.mock('@/api/sales-orders', () => ({
  useCreateSalesOrder: vi.fn(),
  useUpdateSalesOrder: vi.fn(),
  useDeleteSalesOrder: vi.fn(() => ({ mutateAsync: vi.fn() })),
}))

const asMock = <T extends (...args: never[]) => unknown>(fn: T) => fn as unknown as ReturnType<typeof vi.fn>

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
      useSalesOrderDraft(form, toSalesOrderPayload)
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

describe('useSalesOrderDraft create retry (AUT-3351)', () => {
  beforeEach(() => vi.clearAllMocks())

  const setup = (create: ReturnType<typeof vi.fn>, update: ReturnType<typeof vi.fn>) => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: create })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: update })
    return renderHook(() => {
      const form = useForm<SalesOrderForm>({ defaultValues: { customer_id: 'cust-1', notes: '', items: [row] } })
      void form.formState.isDirty
      const draft = useSalesOrderDraft(form, toSalesOrderPayload)
      return { form, draft }
    })
  }

  it('retries a create whose response was lost with the same key and payload, then updates the edit', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    const update = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    const { result } = setup(create, update)

    await act(async () => {
      await result.current.draft.flush()
    })
    expect(create).toHaveBeenCalledTimes(1)

    act(() => {
      result.current.form.setValue('items.0.quantity', 5, { shouldDirty: true })
    })
    await act(async () => {
      await result.current.draft.flush()
    })

    expect(create).toHaveBeenCalledTimes(2)
    const [first, second] = create.mock.calls.map(([arg]) => arg)
    expect(second.idempotencyKey).toBe(first.idempotencyKey)
    expect(second.items[0].quantity).toBe(first.items[0].quantity)
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith({
      id: 'so-1',
      data: expect.objectContaining({ items: [expect.objectContaining({ id: 'line-1', quantity: 5 })] }),
    })
  })

  it('sends the edited form on the next save after the server rejected the create', async () => {
    const create = vi
      .fn()
      .mockRejectedValueOnce(createHttpError('Bad Request', 400))
      .mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    const { result } = setup(create, vi.fn())

    await act(async () => {
      await result.current.draft.flush()
    })
    act(() => {
      result.current.form.setValue('items.0.quantity', 2, { shouldDirty: true })
    })
    await act(async () => {
      await result.current.draft.flush()
    })

    expect(create).toHaveBeenCalledTimes(2)
    const [first, second] = create.mock.calls.map(([arg]) => arg)
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey)
    expect(second.items[0].quantity).toBe(2)
  })

  it('never passes an abort signal to the create, so a new order cannot be cut off halfway', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    const { result } = setup(create, vi.fn())
    await act(async () => {
      await result.current.draft.flush()
    })
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0]).not.toHaveProperty('signal')
  })
})

describe('useSalesOrderDraft without lines', () => {
  beforeEach(() => vi.clearAllMocks())

  it('does not create an order for a customer without lines, then creates once a line exists', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: create })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn() })

    const { result } = renderHook(() => {
      const form = useForm<SalesOrderForm>({ defaultValues: { customer_id: '', notes: '', items: [] } })
      void form.formState.isDirty
      useSalesOrderDraft(form, toSalesOrderPayload)
      return form
    })

    act(() => {
      result.current.setValue('customer_id', 'cust-1', { shouldDirty: true })
    })
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(create).not.toHaveBeenCalled()

    act(() => {
      result.current.setValue('items', [row], { shouldDirty: true })
    })
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1), { timeout: 3000 })
  })
})

describe('useSalesOrderDraft discardEmptyDraft', () => {
  beforeEach(() => vi.clearAllMocks())

  const setup = (create: ReturnType<typeof vi.fn>, remove: ReturnType<typeof vi.fn>) => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: create })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 'so-1', items: [] }) })
    asMock(salesOrdersApi.useDeleteSalesOrder).mockReturnValue({ mutateAsync: remove })
    return renderHook(() => {
      const form = useForm<SalesOrderForm>({ defaultValues: { customer_id: 'cust-1', notes: '', items: [row] } })
      void form.formState.isDirty
      const draft = useSalesOrderDraft(form, toSalesOrderPayload)
      return { form, draft }
    })
  }

  it('deletes a created draft whose lines were removed, and keeps one that still has lines', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    const remove = vi.fn().mockResolvedValue('so-1')
    const { result } = setup(create, remove)

    act(() => {
      result.current.form.setValue('notes', 'a', { shouldDirty: true })
    })
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1), { timeout: 3000 })

    await act(async () => {
      expect(await result.current.draft.discardEmptyDraft()).toBe(true)
    })
    expect(remove).not.toHaveBeenCalled()

    act(() => {
      result.current.form.setValue('items', [], { shouldDirty: true })
    })
    await act(async () => {
      expect(await result.current.draft.discardEmptyDraft()).toBe(true)
    })
    expect(remove).toHaveBeenCalledWith('so-1')
  })

  it('does nothing when no draft was ever created', async () => {
    const remove = vi.fn()
    const { result } = setup(vi.fn(), remove)
    await act(async () => {
      expect(await result.current.draft.discardEmptyDraft()).toBe(true)
    })
    expect(remove).not.toHaveBeenCalled()
  })
})

describe('toSalesOrderPayload', () => {
  it('omits the tax rate of new lines so the server applies the legal entity default', () => {
    const payload = toSalesOrderPayload({
      customer_id: 'cust-1',
      vehicle_id: '',
      notes: '',
      items: [
        { catalog_item_id: 'c1', description: 'Filter', quantity: 1, unit_price: 10 },
        { order_item_id: 'l2', catalog_item_id: 'c2', description: 'Export', quantity: 1, unit_price: 5, tax_rate: 0 },
      ],
    })

    expect(payload.items[0]).not.toHaveProperty('tax_rate')
    expect(payload.items[1]).toMatchObject({ id: 'l2', tax_rate: 0 })
  })

  it('sends the chosen vehicle, or null when none is chosen', () => {
    const base = { customer_id: 'cust-1', notes: '', items: [] }
    expect(toSalesOrderPayload({ ...base, vehicle_id: 'veh-1' }).vehicle_id).toBe('veh-1')
    expect(toSalesOrderPayload({ ...base, vehicle_id: '' }).vehicle_id).toBeNull()
  })
})

describe('useSalesOrderDraft leaving the detail page (AUT-3358)', () => {
  beforeEach(() => vi.clearAllMocks())

  const setup = () => {
    const update = vi.fn().mockResolvedValue({ id: 'so-1', items: [{ id: 'line-1' }] })
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: update })
    const view = renderHook(() => {
      const form = useForm<SalesOrderForm>({
        defaultValues: { customer_id: 'cust-1', notes: '', items: [{ ...row, order_item_id: 'line-1' }] },
      })
      const draft = useSalesOrderDraft(form, toSalesOrderPayload, 'so-1')
      return { form, draft }
    })
    act(() => {
      view.result.current.form.setValue('items.0.quantity', 7)
    })
    return { ...view, update }
  }

  it('sends a pending edit when the page is left', async () => {
    const { unmount, update } = setup()
    unmount()
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
  })

  it('sends nothing after the entries were discarded', async () => {
    const { result, unmount, update } = setup()
    act(() => result.current.draft.discardOnLeave())
    unmount()
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(update).not.toHaveBeenCalled()
  })
})

describe('useSalesOrderDraft saves only what changed', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  /** In small steps, because React renders only between them. */
  const wait = async (ms: number) => {
    for (let passed = 0; passed < ms; passed += 50) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50)
      })
    }
  }
  const answerAfter = (ms: number, answer: () => Promise<unknown>) =>
    vi.fn(() => new Promise((resolve) => setTimeout(resolve, ms)).then(answer))

  const setup = (create: ReturnType<typeof vi.fn>, update: ReturnType<typeof vi.fn>, orderId?: string) => {
    asMock(salesOrdersApi.useCreateSalesOrder).mockReturnValue({ mutateAsync: create })
    asMock(salesOrdersApi.useUpdateSalesOrder).mockReturnValue({ mutateAsync: update })
    return renderHook(() => {
      const form = useForm<SalesOrderForm>({ defaultValues: { customer_id: 'cust-1', notes: '', items: [row] } })
      return { form, draft: useSalesOrderDraft(form, toSalesOrderPayload, orderId) }
    }).result
  }

  it('sends a failed save again only after the next change or on request', async () => {
    const update = answerAfter(150, () => Promise.reject(new Error('boom')))
    const result = setup(vi.fn(), update, 'so-1')

    act(() => result.current.form.setValue('items.0.quantity', 5))
    await wait(5000)
    expect(update).toHaveBeenCalledTimes(1)
    expect(result.current.draft.saveStatus).toBe('error')

    act(() => void result.current.draft.flush())
    await wait(5000)
    expect(update).toHaveBeenCalledTimes(2)

    act(() => result.current.form.setValue('items.0.quantity', 6))
    await wait(5000)
    expect(update).toHaveBeenCalledTimes(3)
  })

  it('sends the removal of the last line that was made while the order was being created', async () => {
    const create = answerAfter(2000, () => Promise.resolve({ id: 'so-1', items: [{ id: 'line-1' }] }))
    const update = answerAfter(50, () => Promise.resolve({ id: 'so-1', items: [] }))
    const result = setup(create, update)

    act(() => result.current.form.setValue('notes', 'a'))
    await wait(1000)
    expect(create).toHaveBeenCalledTimes(1)
    act(() => result.current.form.setValue('items', []))
    await wait(5000)

    expect(create).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledTimes(1)
    expect(update).toHaveBeenCalledWith({ id: 'so-1', data: expect.objectContaining({ items: [] }) })
  })
})
