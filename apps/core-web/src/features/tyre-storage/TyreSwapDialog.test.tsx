import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deInventory from '../../../../../locales/de/inventory.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { TyreSwapDialog } from './TyreSwapDialog'

const swap = deInventory.tyreStorage.swap
const warningDe = deInventory.tyreStorage.actionDialog.outboundWarning

const { mutateAsync, vehicleSets, detail } = vi.hoisted(() => ({
  mutateAsync: vi.fn(),
  vehicleSets: { current: [] as unknown[] },
  detail: { current: {} as { data?: unknown; isError?: boolean } },
}))
vi.mock('@/api/tyre-storage-customer-informed', () => ({ useMarkCustomerInformed: () => ({ mutate: vi.fn(), isPending: false }) }))
vi.mock('@/access/use-access', () => ({ useAccess: () => null }))
vi.mock('@/api/locations', () => ({ useLocations: () => ({ data: [{ id: 'rack-1', code: 'R1', type: 'customer_storage' }] }) }))
vi.mock('@/api/tyre-storage', () => ({
  useTyreSetsByVehicle: () => ({ data: { data: vehicleSets.current } }),
  useTyreSet: () => detail.current,
  useSwapTyreSets: () => ({ mutateAsync, isPending: false, isError: false }),
  useTyreBinOccupancy: () => ({ data: undefined, isFetching: false }),
  useTyreStorageSettings: () => ({ data: undefined }),
}))

const worn = { status: 'URGENT', reasonCodes: ['TREAD_BELOW_LEGAL_MINIMUM'], minimumTreadMm: 1.4 }
const stored = { id: 'winter', label: 'Winter 18', season: 'WINTER', status: 'IN_STORAGE', locationId: 'rack-1', binLabel: 'A3' }
const wheels = ['FL', 'FR', 'RL', 'RR'].map((position) => ({
  position, season: 'SUMMER', construction: 'RADIAL', winterMarking: 'NONE', brand: 'Michelin', model: '', dot: '2323',
  size: position.startsWith('R') ? '255/40 R17' : '225/45 R17', evaluation: worn,
}))
const measurement = { measuredAt: '2026-04-01T08:00:00.000Z', weightClass: 'OVER_3500_KG', wheels }
const onVehicle = { id: 'summer', label: 'Sommer 17', season: 'SUMMER', status: 'ON_VEHICLE', latestMeasurement: measurement }

function renderDialog() {
  render(
    <MemoryRouter>
      <TyreSwapDialog open onOpenChange={vi.fn()} order={{ id: 'order-1', customerId: 'c-1', vehicleId: 'v-1' }} />
    </MemoryRouter>,
  )
}

const submitButton = () => screen.getByRole('button', { name: swap.submit })
const input = (id: string) => document.getElementById(id) as HTMLInputElement

registerGermanUiForTests()

describe('TyreSwapDialog', () => {
  beforeEach(() => {
    mutateAsync.mockReset().mockResolvedValue({})
    vehicleSets.current = [stored, onVehicle]
    detail.current = { data: stored }
  })
  afterEach(cleanup)

  it('warns from the recorded evaluation that only the detail response carries', async () => {
    detail.current = { data: { ...stored, recordedEvaluation: { FL: worn } } }
    renderDialog()
    expect(await screen.findByTestId('tyre-outbound-warning')).toHaveTextContent(warningDe.belowLegal)
  })

  it('warns from the latest measurement of the outgoing set', async () => {
    detail.current = { data: { ...stored, latestMeasurement: measurement } }
    renderDialog()
    expect(await screen.findByTestId('tyre-outbound-warning')).toHaveTextContent(warningDe.belowLegal)
  })

  it.each([
    [{}, swap.checkPending],
    [{ isError: true }, swap.checkFailed],
  ])('does not book while the outgoing set is unchecked (%o)', async (state, reason) => {
    detail.current = state
    renderDialog()
    expect(await screen.findByText(reason)).toBeInTheDocument()
    expect(submitButton()).toBeDisabled()
  })

  it('shows the other rear size and weight class of a measured set and keeps them on a front edit', async () => {
    renderDialog()
    await waitFor(() => expect(input('wheels.2.size')?.value).toBe('255/40 R17'))
    expect(input('tyre-weight-class').value).toBe('OVER_3500_KG')
    fireEvent.change(input('wheels.0.size'), { target: { value: '215/45 R17' } })
    expect(input('wheels.2.size').value).toBe('255/40 R17')
    const dialog = screen.getByRole('dialog')
    for (const tread of within(dialog).getAllByRole('textbox').filter((field) => field.hasAttribute('data-tread'))) {
      fireEvent.change(tread, { target: { value: '5' } })
    }
    await waitFor(() => expect(submitButton()).toBeEnabled())
    fireEvent.click(submitButton())
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    const { body } = mutateAsync.mock.calls[0][0]
    expect(body.weightClass).toBe('OVER_3500_KG')
    expect(body.wheels.map((wheel: { size: string }) => wheel.size)).toEqual(['215/45 R17', '215/45 R17', '255/40 R17', '255/40 R17'])
  })

  it('asks when the bin was taken meanwhile and books the swap with the confirmation (AUT-4187)', async () => {
    mutateAsync.mockRejectedValueOnce({ status: 409, data: { code: 'TYRE_BIN_OCCUPIED', params: { bin: 'R-01', occupant: 'Huber', freeBin: 'R-05' } } })
    renderDialog()
    const measure = screen.getByRole('checkbox', { name: swap.measure })
    if (measure.getAttribute('aria-checked') === 'true') fireEvent.click(measure)
    await waitFor(() => expect(submitButton()).toBeEnabled())
    fireEvent.click(submitButton())

    const ask = await screen.findByRole('alertdialog', { name: deInventory.tyreStorage.binOccupancy.takenTitle })
    expect(ask).toHaveTextContent('Fach R-01 ist gerade von Huber belegt. R-05 ist frei.')
    fireEvent.click(within(ask).getByRole('button', { name: deInventory.tyreStorage.binOccupancy.confirm }))

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
    expect(mutateAsync.mock.calls[1][0].body).toMatchObject({ confirmOccupiedBin: true })
    expect(mutateAsync.mock.calls[1][0].idempotencyKey).toBe(mutateAsync.mock.calls[0][0].idempotencyKey)
  })
})
