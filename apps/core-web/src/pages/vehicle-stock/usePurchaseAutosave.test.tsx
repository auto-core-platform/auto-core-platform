import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreateVehiclePurchaseInput } from '@/api/vehicle-stock'
import { usePurchaseAutosave } from './usePurchaseAutosave'

const { createPurchase, updatePurchase } = vi.hoisted(() => ({ createPurchase: vi.fn(), updatePurchase: vi.fn() }))
vi.mock('@/api/vehicle-stock', () => ({
  useCreateVehiclePurchase: () => ({ mutateAsync: createPurchase }),
  useUpdateVehiclePurchase: () => ({ mutateAsync: updatePurchase }),
}))

const payload = (color: string) => ({ color }) as CreateVehiclePurchaseInput
const debounce = () => act(() => vi.advanceTimersByTimeAsync(750))

function setup({ inStock = false } = {}) {
  const lastSavedSerialized = { current: null as string | null }
  const props = {
    isDraft: true,
    vinInStockId: null,
    lastSavedSerialized,
    checkVin: vi.fn(async () => inStock),
    learnFromError: vi.fn(() => false),
    onCreated: vi.fn(),
    onError: vi.fn(),
  }
  const hook = renderHook(
    (input: { purchaseId: string; payload: CreateVehiclePurchaseInput }) => usePurchaseAutosave({ ...props, ...input }),
    { initialProps: { purchaseId: '', payload: payload('R') } },
  )
  return { ...hook, props }
}

describe('usePurchaseAutosave', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.resetAllMocks()
  })

  it('creates once while the first save runs and saves the later input afterwards', async () => {
    let answer: (created: { id: string }) => void = () => {}
    createPurchase.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const { result, rerender, props } = setup()
    await debounce()

    rerender({ purchaseId: '', payload: payload('Rot') })
    await debounce()
    expect(createPurchase).toHaveBeenCalledTimes(1)

    await act(async () => answer({ id: 'purchase-1' }))
    expect(props.onCreated).toHaveBeenCalledWith('purchase-1')
    rerender({ purchaseId: 'purchase-1', payload: payload('Rot') })
    await debounce()
    expect(updatePurchase).toHaveBeenCalledWith({ id: 'purchase-1', data: expect.objectContaining({ color: 'Rot' }) })
    expect(result.current.saveStatus).toBe('saved')
  })

  it('clears an emptied optional field on update and omits it on create', async () => {
    createPurchase.mockResolvedValue({ id: 'purchase-1' })
    const { rerender } = setup()
    await debounce()
    expect(createPurchase).toHaveBeenCalledWith(payload('R'))

    rerender({ purchaseId: 'purchase-1', payload: {} as CreateVehiclePurchaseInput })
    await debounce()
    expect(updatePurchase).toHaveBeenCalledWith({
      id: 'purchase-1',
      data: expect.objectContaining({ color: null, plate: null }),
    })
  })

  it('does not repeat a failed save until the input changes', async () => {
    createPurchase.mockRejectedValue(new Error('down'))
    const { result, rerender, props } = setup()
    await debounce()
    await debounce()
    expect(createPurchase).toHaveBeenCalledTimes(1)
    expect(props.onError).toHaveBeenCalledTimes(1)
    expect(result.current.saveStatus).toBe('error')

    rerender({ purchaseId: '', payload: payload('Rot') })
    await debounce()
    expect(createPurchase).toHaveBeenCalledTimes(2)
  })

  it('saves the shown values at once on flush and reports a refused save', async () => {
    createPurchase.mockResolvedValueOnce({ id: 'purchase-1' })
    updatePurchase.mockRejectedValue(new Error('down'))
    const { result, rerender } = setup()
    await act(async () => {
      expect(await result.current.flush()).toBe(true)
    })
    expect(createPurchase).toHaveBeenCalledWith(payload('R'))

    rerender({ purchaseId: 'purchase-1', payload: payload('Rot') })
    await act(async () => {
      expect(await result.current.flush()).toBe(false)
    })
    expect(result.current.saveFailed()).toBe(true)
    expect(result.current.hasPendingSave()).toBe(false)
    expect(result.current.failureReason).not.toBeNull()
  })

  it('saves nothing and asks once when the VIN is already in stock', async () => {
    const { result, props } = setup({ inStock: true })
    await debounce()
    await debounce()
    expect(props.checkVin).toHaveBeenCalledTimes(1)
    expect(createPurchase).not.toHaveBeenCalled()
    expect(result.current.saveStatus).toBe('idle')
  })
})
