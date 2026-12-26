import { act, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VehicleSale } from '@/api/vehicle-stock'
import { EMPTY_CONTRACT_VALUES } from './vehicle-sale-contract-form'
import { useVehicleSaleAutosave } from './useVehicleSaleAutosave'
import { buildVehicleSaleDraftFacts } from './vehicle-sale-draft'

const { createSale, updateSale, requestLine } = vi.hoisted(() => ({ createSale: vi.fn(), updateSale: vi.fn(), requestLine: vi.fn() }))
vi.mock('@/api/vehicle-stock', () => ({
  useCreateVehicleSale: () => ({ mutateAsync: createSale }),
  useUpdateVehicleSale: () => ({ mutateAsync: updateSale }),
  requestVehicleSaleLine: requestLine,
}))

const existing = { id: 'sale-1', vehicle_id: 'vehicle-1', customer_id: 'buyer-1', sale_price: 14990 } as unknown as VehicleSale
const facts = (salePrice: number) => buildVehicleSaleDraftFacts({
  vehicleId: 'vehicle-1', customerId: 'buyer-1', sellerEmployeeId: null, salePrice, contractDate: '', handoverDate: '',
  buyerIsConsumer: true, shorteningNegotiated: false, warrantyNote: '', garantieMonths: null, garantieTerms: '', contract: EMPTY_CONTRACT_VALUES, warrantyExcludable: false,
})

beforeEach(() => {
  vi.useFakeTimers()
  updateSale.mockReset()
  requestLine.mockReset()
})
afterEach(() => vi.useRealTimers())

it('sends a price once when the page re-renders while its save is running', async () => {
  const onCreated = vi.fn()
  let finish = () => {}
  updateSale.mockImplementation(() => new Promise<void>((resolve) => { finish = resolve }))
  const { rerender } = renderHook(
    (props: { facts: ReturnType<typeof facts> }) =>
      useVehicleSaleAutosave({ routeSaleId: 'sale-1', existing, enabled: true, onCreated, ...props }),
    { initialProps: { facts: facts(13500) }, wrapper: MemoryRouter },
  )
  await act(() => vi.advanceTimersByTimeAsync(750))
  expect(updateSale).toHaveBeenCalledTimes(1)

  rerender({ facts: facts(13500) })
  await act(async () => finish())
  await act(() => vi.advanceTimersByTimeAsync(2_000))
  expect(updateSale).toHaveBeenCalledTimes(1)
})

/** The page with a stored price of 90; `answers` settles the saves in the order they were sent. */
function openSale() {
  const answers: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
  updateSale.mockImplementation(() => new Promise<void>((resolve, reject) => { answers.push({ resolve, reject }) }))
  const onCreated = vi.fn()
  const stored = { ...existing, sale_price: 90 } as VehicleSale
  const { result, rerender } = renderHook(
    (props: { facts: ReturnType<typeof facts> }) =>
      useVehicleSaleAutosave({ routeSaleId: 'sale-1', existing: stored, enabled: true, onCreated, ...props }),
    { initialProps: { facts: facts(90) }, wrapper: MemoryRouter },
  )
  const type = async (price: number) => {
    rerender({ facts: facts(price) })
    await act(() => vi.advanceTimersByTimeAsync(750))
  }
  return { result, type, answers, sent: () => updateSale.mock.calls.map(([input]) => input.data.sale_price) }
}

it('sends a price again when the save in between got no answer: the server may hold that one', async () => {
  const { result, type, answers, sent } = openSale()
  await type(100)
  await type(200)
  await type(100)
  await act(async () => answers[0].resolve())
  await act(async () => answers[1].reject(new TypeError('Failed to fetch')))
  expect(sent()).toEqual([100, 200, 100])

  await act(async () => answers[2].resolve())
  expect(result.current.hasPendingSave()).toBe(false)
})

it('sends the last saved price again when the user returns to it after a lost answer', async () => {
  const { result, type, answers, sent } = openSale()
  await type(100)
  await act(async () => answers[0].resolve())
  await type(200)
  await act(async () => answers[1].reject(new TypeError('Failed to fetch')))
  await type(100)
  expect(sent()).toEqual([100, 200, 100])

  await act(async () => answers[2].resolve())
  expect(result.current.hasPendingSave()).toBe(false)
})

it('saves the typed price on the car position once the sale has further positions (AUT-4545)', async () => {
  const withExtras = {
    ...existing,
    sale_price: 15585,
    buyer_is_consumer: true,
    lines: [
      { id: 'car', line_type: 'VEHICLE', unit_price_gross: 14990, total_gross: 14990 },
      { id: 'wheels', line_type: 'ACCESSORY', unit_price_gross: 595, total_gross: 595 },
    ],
  } as unknown as VehicleSale
  updateSale.mockResolvedValue(undefined)
  const onCreated = vi.fn()
  const { rerender } = renderHook(
    (props: { facts: ReturnType<typeof facts> }) =>
      useVehicleSaleAutosave({ routeSaleId: 'sale-1', existing: withExtras, enabled: true, onCreated, ...props }),
    { initialProps: { facts: facts(14990) }, wrapper: MemoryRouter },
  )
  await act(() => vi.advanceTimersByTimeAsync(750))
  // Reopening the unchanged sale saves nothing.
  expect(updateSale).not.toHaveBeenCalled()

  rerender({ facts: facts(14500) })
  await act(() => vi.advanceTimersByTimeAsync(750))
  expect(requestLine).toHaveBeenCalledWith('sale-1', { type: 'update', lineId: 'car', data: { unit_price_gross: 14500 } })
  expect(updateSale.mock.calls[0][0].data.sale_price).toBeUndefined()
})
