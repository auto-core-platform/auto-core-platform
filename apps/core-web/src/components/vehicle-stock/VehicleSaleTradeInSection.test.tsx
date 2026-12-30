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

const input = (field: 'allowanceLabel' | 'vin' | 'make' | 'model' | 'year' | 'mileage') =>
  screen.getByLabelText(deVehicleStock.sale.tradeIn[field], { exact: true })

function renderStored() {
  const ref = createRef<VehicleSaleTradeInHandle>()
  render(<VehicleSaleTradeInSection ref={ref} saleId="sale-1" salePrice={14990} purchase={stored} editable customer={null} />)
  return ref
}

describe('VehicleSaleTradeInSection unsaved state', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['a trailing space in the model', 'model', '500 '],
    ['the allowance retyped without grouping', 'allowanceLabel', '5000'],
    ['the VIN retyped in lower case', 'vin', 'wvwzzz1jzxw000002'],
  ] as const)('has nothing to save after %s', async (_name, field, typed) => {
    const ref = renderStored()
    fireEvent.change(input(field), { target: { value: typed } })

    expect(ref.current?.unsaved()).toEqual(clean)
    await act(() => ref.current!.flush())
    expect(upsert).not.toHaveBeenCalled()
  })

  it.each([
    ['incomplete', ['allowanceLabel']],
    ['empty', ['allowanceLabel', 'vin', 'make', 'model', 'year', 'mileage']],
  ] as const)('lets flush wait for the running save when the form has become %s', async (_name, emptied) => {
    let answer: (sale: unknown) => void = () => {}
    upsert.mockReturnValue(new Promise((resolve) => { answer = resolve }))
    const ref = renderStored()
    fireEvent.change(input('allowanceLabel'), { target: { value: '4000' } })
    let first: Promise<void> = Promise.resolve()
    await act(async () => { first = ref.current!.flush() })

    for (const field of emptied) fireEvent.change(input(field), { target: { value: '' } })
    let settled = false
    let second: Promise<unknown> = Promise.resolve()
    await act(async () => {
      second = ref.current!.flush().catch((error: unknown) => error).finally(() => { settled = true })
    })
    // Settling now would make the leave guard retry on settled promises only, so the response never arrives.
    expect(settled).toBe(false)

    await act(async () => {
      answer({ trade_in_purchase: stored })
      await Promise.all([first, second])
    })
    expect(ref.current?.unsaved()).toEqual({ pending: false, failed: false, unsavable: true })
  })

  it.each([
    ['DRAFT', 0],
    ['RECEIVED', 1],
  ] as const)('says on removal that a %s trade-in leaves stock: %i (AUT-3586)', (status, lines) => {
    render(<VehicleSaleTradeInSection saleId="sale-1" salePrice={14990} purchase={{ ...stored, status }} editable customer={null} />)

    expect(screen.queryAllByText(deVehicleStock.sale.tradeIn.removeBooked)).toHaveLength(lines)
  })

  it('takes only the seller part off the amount due when the car has a loan (AUT-4601)', () => {
    render(<VehicleSaleTradeInSection saleId="sale-1" salePrice={14990} purchase={stored} bankAmount="3000.00" editable customer={null} />)

    // 14,990 less the 2,000 of the 5,000 that are left after the bank.
    expect(screen.getByText(/12\.990,00/)).toBeInTheDocument()
  })

  it('names the missing loan amount instead of an amount due (AUT-4791)', () => {
    render(<VehicleSaleTradeInSection saleId="sale-1" salePrice={14990} purchase={stored} bankAmount={null} editable customer={null} />)

    expect(screen.getByText(deVehicleStock.sale.tradeIn.restUnknown)).toBeInTheDocument()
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

describe('VehicleSaleTradeInSection actual value (AUT-4240)', () => {
  beforeEach(() => vi.clearAllMocks())

  const label = deVehicleStock.sale.tradeIn.actualValueLabel
  const renderAt = (purchase: Parameters<typeof VehicleSaleTradeInSection>[0]['purchase'] = stored) => {
    const ref = createRef<VehicleSaleTradeInHandle>()
    render(
      <VehicleSaleTradeInSection ref={ref} saleId="sale-1" salePrice={14990} purchase={purchase} editable actualValueApplies customer={null} />,
    )
    return ref
  }

  it('prefills the allowance, follows it and has nothing to save', async () => {
    const ref = renderAt()

    expect(screen.getByLabelText(label)).toHaveValue('5.000,00')
    expect(ref.current?.unsaved()).toEqual(clean)
    fireEvent.change(input('allowanceLabel'), { target: { value: '4500' } })
    expect(screen.getByLabelText(label)).toHaveValue('4.500,00')
  })

  it('saves a lower actual value and leaves the amount due as it is', async () => {
    upsert.mockResolvedValue({ trade_in_purchase: stored })
    const ref = renderAt()

    fireEvent.change(screen.getByLabelText(label), { target: { value: '4000' } })
    await act(() => ref.current!.flush())

    expect(upsert).toHaveBeenCalledWith({ id: 'sale-1', data: expect.objectContaining({ allowance: 5000, actual_value: 4000 }) })
    expect(screen.getByText(/9\.990,00/)).toBeInTheDocument()
  })

  it('refuses an actual value above the allowance', async () => {
    const ref = renderAt()

    fireEvent.change(screen.getByLabelText(label), { target: { value: '5001' } })

    expect(screen.getByText(deVehicleStock.sale.tradeIn.actualValueInvalid)).toBeInTheDocument()
    await expect(act(() => ref.current!.flush())).rejects.toThrow(deVehicleStock.sale.tradeIn.actualValueInvalid)
    expect(upsert).not.toHaveBeenCalled()
  })

  it('shows the stored value', () => {
    renderAt({ ...stored, trade_in_actual_value: '4000.00' })

    expect(screen.getByLabelText(label)).toHaveValue('4.000,00')
  })

  it('has no field without the flag (DE)', () => {
    renderStored()

    expect(screen.queryByLabelText(label)).not.toBeInTheDocument()
  })
})
