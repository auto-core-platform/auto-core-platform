import { createRef } from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deVehicleStock } from '@/test/de-vehicleStock'
import { VehicleSaleTradeInSection, type VehicleSaleTradeInHandle } from './VehicleSaleTradeInSection'

const upsert = vi.fn()
const remove = vi.fn()
vi.mock('@/api/vehicle-stock', () => ({
  useUpsertVehicleSaleTradeIn: () => ({ mutateAsync: upsert }),
  useRemoveVehicleSaleTradeIn: () => ({ mutateAsync: remove }),
}))
vi.mock('@/components/vehicle-stock/TradeInVehicleLookup', () => ({ TradeInVehicleLookup: () => null }))

const stored = {
  id: 'trade-in-1',
  purchase_number: 'VP-0001',
  status: 'DRAFT' as const,
  purchase_price: 5000,
  vin: 'WVWZZZ1JZXW000002',
  make: 'Fiat',
  model: '500',
  year: 2015,
  mileage: 90000,
  first_registration_date: null,
  plate: null,
  color: null,
}

const clean = { pending: false, failed: false, unsavable: false }

function renderStored() {
  const ref = createRef<VehicleSaleTradeInHandle>()
  render(<VehicleSaleTradeInSection ref={ref} saleId="sale-1" salePrice={14990} purchase={stored} editable customer={null} />)
  return ref
}

describe('VehicleSaleTradeInSection unsaved state', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['a trailing space in the model', '500', '500 '],
    ['decimals added to the allowance', '5000', '5000.00'],
    ['the VIN retyped in lower case', 'WVWZZZ1JZXW000002', 'wvwzzz1jzxw000002'],
  ])('has nothing to save after %s', async (_name, shown, typed) => {
    const ref = renderStored()
    fireEvent.change(screen.getByDisplayValue(shown), { target: { value: typed } })

    expect(ref.current?.unsaved()).toEqual(clean)
    await act(() => ref.current!.flush())
    expect(upsert).not.toHaveBeenCalled()
  })

  it('has nothing to save after the trade-in was removed', async () => {
    remove.mockResolvedValue(undefined)
    const ref = renderStored()

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: deVehicleStock.sale.tradeIn.remove }))
    })

    expect(remove).toHaveBeenCalledWith('sale-1')
    expect(ref.current?.unsaved()).toEqual(clean)
  })
})
