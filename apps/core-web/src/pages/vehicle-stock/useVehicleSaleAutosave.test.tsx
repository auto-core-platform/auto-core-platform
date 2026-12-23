import { act, renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { VehicleSale } from '@/api/vehicle-stock'
import { useVehicleSaleAutosave } from './useVehicleSaleAutosave'
import { buildVehicleSaleDraftFacts } from './vehicle-sale-draft'

const { createSale, updateSale } = vi.hoisted(() => ({ createSale: vi.fn(), updateSale: vi.fn() }))
vi.mock('@/api/vehicle-stock', () => ({
  useCreateVehicleSale: () => ({ mutateAsync: createSale }),
  useUpdateVehicleSale: () => ({ mutateAsync: updateSale }),
}))

const existing = { id: 'sale-1', vehicle_id: 'vehicle-1', customer_id: 'buyer-1', sale_price: 14990 } as unknown as VehicleSale
const facts = (salePrice: number) => buildVehicleSaleDraftFacts({
  vehicleId: 'vehicle-1', customerId: 'buyer-1', sellerEmployeeId: null, salePrice, contractDate: '', handoverDate: '',
  buyerIsConsumer: true, shorteningNegotiated: false, warrantyNote: '', garantieMonths: null, garantieTerms: '',
})

beforeEach(() => vi.useFakeTimers())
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
