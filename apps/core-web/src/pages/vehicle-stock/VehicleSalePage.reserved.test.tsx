import { act, cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { accessForRole } from '@/access/test-access'
import * as vehicleStockApi from '@/api/vehicle-stock'
import { deVehicleStock } from '@/test/de-vehicleStock'
import VehicleSalePage from './VehicleSalePage'

const { createSale } = vi.hoisted(() => ({ createSale: vi.fn() }))

vi.mock('@/access/use-access', () => ({ useAccess: () => accessForRole('ADMIN') }))
vi.mock('@/api/auth-session', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/api/auth-session')>(),
  useAuthSession: () => ({ data: { effectiveCapabilities: { nova: false, pickerl57a: true, kaufvertragAt: true, willhabenExport: true } } }),
}))
vi.mock('@/api/vehicle-stock')
vi.mock('@/api/vehicle-notices', () => ({
  useVehicleNotices: vi.fn(() => ({ data: { data: [], open_count: 0 } })),
  useAddNoticeTask: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))
// Echoes the picked buyer so the prefill is visible.
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ value }: { value: { first_name: string; last_name: string } | null }) => (
    <div data-testid="buyer">{value ? `${value.first_name} ${value.last_name}` : 'no buyer'}</div>
  ),
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const reservedVehicle = {
  id: 'vehicle-1',
  year: 2022,
  make: 'Volvo',
  model: 'V60',
  cost_basis: 10000,
  reserved_for_customer: { id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos', company_name: null },
}

function asMock(fn: unknown) {
  return fn as ReturnType<typeof vi.fn>
}

function renderNewSale() {
  return render(
    <MemoryRouter initialEntries={['/vehicle-stock/sales/new?vehicleId=vehicle-1']}>
      <Routes><Route path="/vehicle-stock/sales/:id" element={<VehicleSalePage />} /></Routes>
    </MemoryRouter>,
  )
}

describe('VehicleSalePage reserved vehicle', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    asMock(vehicleStockApi.useVehicleSale).mockReturnValue({ data: undefined })
    asMock(vehicleStockApi.useCreateVehicleSale).mockReturnValue({ mutateAsync: createSale })
    asMock(vehicleStockApi.useUpdateVehicleSale).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(vehicleStockApi.useFinalizeVehicleSale).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(vehicleStockApi.useUpsertVehicleSaleTradeIn).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(vehicleStockApi.useRemoveVehicleSaleTradeIn).mockReturnValue({ mutateAsync: vi.fn() })
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({ data: reservedVehicle })
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('prefills the buyer with the reserving customer and shows the reservation', () => {
    renderNewSale()

    expect(screen.getByTestId('buyer')).toHaveTextContent('Susi Sorglos')
    expect(
      screen.getByText(deVehicleStock.sale.reservedBuyerHint.replace('{{name}}', 'Susi Sorglos')),
    ).toBeInTheDocument()
  })

  it('shows no reservation hint and no buyer for an unreserved vehicle', () => {
    asMock(vehicleStockApi.useVehicleStockDetail).mockReturnValue({
      data: { ...reservedVehicle, reserved_for_customer: null },
    })
    renderNewSale()

    expect(screen.getByTestId('buyer')).toHaveTextContent('no buyer')
    expect(screen.queryByText(/Reserviert für/)).not.toBeInTheDocument()
  })

  it('names the reserving customer and the next step when the API refuses another buyer', async () => {
    createSale.mockRejectedValue(
      Object.assign(new Error('Vehicle is reserved for a different customer'), {
        status: 409,
        data: {
          statusCode: 409,
          code: 'VEHICLE_SALE_RESERVED_FOR_OTHER_CUSTOMER',
          message: 'Vehicle is reserved for a different customer',
          customerName: 'Susi Sorglos',
        },
      }),
    )
    renderNewSale()
    const price = screen.getByLabelText(deVehicleStock.sale.salePriceGross)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(price, '15000')
      price.dispatchEvent(new Event('input', { bubbles: true }))
      await vi.advanceTimersByTimeAsync(750)
    })

    expect(createSale).toHaveBeenCalledWith(expect.objectContaining({ customer_id: 'cust-susi' }))
    const message = vi.mocked(toast.error).mock.calls[0]?.[0]
    expect(message).toContain('Susi Sorglos')
    expect(message).toContain('Reservierung')
    expect(message).not.toContain('Konflikt')
  })
})
