import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import deCommon from '../../../../../locales/de/common.json'
import deVehicles from '../../../../../locales/de/vehicles.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import * as vehiclesApi from '@/api/vehicles'
import type { Vehicle } from '@/api/types'
import { VehicleDialog } from './VehicleDialog'

registerGermanUiForTests()

vi.mock('@/api/vehicles')
vi.mock('@/access/use-access', async () => {
  const { accessForRole } = await import('@/access/test-access')
  return { useAccess: () => accessForRole('ADMIN') }
})
vi.mock('@/components/sales/CustomerSearch', () => ({
  CustomerSearch: ({ onChange }: { onChange: (customer: unknown) => void }) => (
    <button type="button" onClick={() => onChange({ id: 'c2' })}>pick-customer</button>
  ),
}))
vi.mock('@/components/CapabilityGate', () => ({ CapabilityGate: ({ children }: { children: React.ReactNode }) => children }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

const mutateAsync = vi.fn()

const vehicle = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'veh-1', make: 'VW', model: 'Zweier', year: 2019, plate: 'W-ZWEI1', vin: 'OLD-VIN-123', engine_code: null,
    customer: { id: 'c1', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann' },
    ...overrides,
  }) as unknown as Vehicle

const queryClient = new QueryClient()
const dialog = (current: Vehicle) => (
  <QueryClientProvider client={queryClient}>
    <MemoryRouter>
      <VehicleDialog open vehicle={current} />
    </MemoryRouter>
  </QueryClientProvider>
)

const type = (from: string, to: string) => fireEvent.change(screen.getByDisplayValue(from), { target: { value: to } })
const save = () => fireEvent.click(screen.getByRole('button', { name: deVehicles.dialog.saveChanges }))

describe('VehicleDialog edit by two people (AUT-3634)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mutateAsync.mockResolvedValue({})
    vi.mocked(vehiclesApi.useUpdateVehicle).mockReturnValue({ mutateAsync } as unknown as ReturnType<typeof vehiclesApi.useUpdateVehicle>)
    vi.mocked(vehiclesApi.useCreateVehicle).mockReturnValue({ mutateAsync: vi.fn() } as unknown as ReturnType<typeof vehiclesApi.useCreateVehicle>)
  })
  afterEach(() => cleanup())

  it('sends only the changed field, not the owner or the other fields a colleague may have changed', async () => {
    render(dialog(vehicle({ vin: null })))
    type('Zweier', 'Dreier')

    save()

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].data).toEqual({ model: 'Dreier', expected_values: { model: 'Zweier' } })
  })

  it('lists the payer of a car without an owner that had one, and sends what is kept (AUT-4697)', async () => {
    const party = (id: string, role: string, is_active: boolean) => ({
      id, role, is_active, valid_from: null,
      customer: { id: `cust-${id}`, type: 'PRIVATE', first_name: 'Erika', last_name: 'Zahlt', company_name: null },
    })
    vi.mocked(vehiclesApi.useVehicle).mockReturnValue({
      data: { id: 'veh-1', customer: null, inventory_role: 'CUSTOMER' },
    } as unknown as ReturnType<typeof vehiclesApi.useVehicle>)
    vi.mocked(vehiclesApi.useVehicleParties).mockReturnValue({
      data: { data: [party('former', 'OWNER', false), party('party-bill', 'BILL_TO', true)] },
    } as unknown as ReturnType<typeof vehiclesApi.useVehicleParties>)
    render(dialog(vehicle({ vin: null, customer: null })))
    fireEvent.click(screen.getByRole('button', { name: 'pick-customer' }))

    expect(screen.getByTestId('handover-parties')).toHaveTextContent('Erika Zahlt')
    fireEvent.click(within(screen.getByTestId('handover-parties')).getByRole('checkbox'))
    save()

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].data).toEqual({
      customer_id: 'c2',
      keep_party_ids: ['party-bill'],
      expected_values: { customer_id: null },
    })
  })

  it('closes an untouched edit without asking and asks after a change', () => {
    const onOpenChange = vi.fn()
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <VehicleDialog open onOpenChange={onOpenChange} vehicle={vehicle()} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    const cancel = () => fireEvent.click(screen.getByRole('button', { name: deCommon.actions.cancel }))
    cancel()
    expect(onOpenChange).toHaveBeenCalledWith(false)

    onOpenChange.mockClear()
    type('Zweier', 'Dreier')
    cancel()
    expect(screen.getByRole('alertdialog', { name: deCommon.discardChanges.title })).toBeInTheDocument()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('never removes the owner when the dialog is reopened after a save that was cancelled while pending', async () => {
    let succeed: () => void = () => undefined
    mutateAsync.mockReturnValueOnce(new Promise((resolve) => { succeed = () => resolve({}) }))
    const stored = vehicle({ vin: null })
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <VehicleDialog vehicle={stored} trigger={<button type="button">open</button>} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'open' }))
    type('Zweier', 'Dreier')
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.cancel }))
    await act(async () => succeed())

    // Reopened before the refetched vehicle arrived.
    fireEvent.click(screen.getByRole('button', { name: 'open' }))
    type('Zweier', 'Vierer')
    save()

    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2))
    expect(mutateAsync.mock.calls[1][0].data).toEqual({ model: 'Vierer', expected_values: { model: 'Zweier' } })
  })

  it('opens an annual vehicle with the box checked and names a conflict on it readably', async () => {
    mutateAsync.mockRejectedValue({ status: 409, data: { code: 'VEHICLE_FIELD_CONFLICT' } })
    vi.mocked(vehiclesApi.requestVehicleJson).mockResolvedValue(vehicle({ vin: null, pickerl_annual: true, model: 'Dreier' }))
    render(dialog(vehicle({ vin: null, pickerl_annual: true })))

    expect(screen.getByRole('checkbox', { name: deVehicles.pickerlAnnual.label })).toBeChecked()

    const { VehicleFieldConflictNotice } = await import('./VehicleFieldConflictNotice')
    cleanup()
    render(<VehicleFieldConflictNotice conflict={{ message: 'x', rows: [{ field: 'pickerl_annual', mine: false, theirs: true }] }} />)

    expect(screen.getByTestId('vehicle-field-conflict')).toHaveTextContent('Jährlich fällig: Ihr Wert „Nein“, gespeichert „Ja“')
  })

  it('shows no late refusal in a dialog that was closed and opened again meanwhile', async () => {
    let refuse: () => void = () => undefined
    mutateAsync.mockReturnValueOnce(
      new Promise((_resolve, reject) => { refuse = () => reject({ status: 409, data: { code: 'VEHICLE_FIELD_CONFLICT' } }) }),
    )
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <VehicleDialog vehicle={vehicle({ vin: null })} trigger={<button type="button">open</button>} />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'open' }))
    type('Zweier', 'Dreier')
    save()
    await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(1))
    fireEvent.click(screen.getByRole('button', { name: deCommon.actions.cancel }))
    fireEvent.click(screen.getByRole('button', { name: deCommon.discardChanges.confirm }))
    fireEvent.click(screen.getByRole('button', { name: 'open' }))

    await act(async () => refuse())

    expect(vehiclesApi.requestVehicleJson).not.toHaveBeenCalled()
    expect(screen.queryByTestId('vehicle-field-conflict')).not.toBeInTheDocument()
  })

  it('accepts the untouched old VIN after a colleague corrected it while the dialog is open', async () => {
    const view = render(dialog(vehicle()))
    type('Zweier', 'Dreier')
    view.rerender(dialog(vehicle({ vin: 'WVWZZZ1KZ8W123456' })))

    save()

    await waitFor(() => expect(mutateAsync).toHaveBeenCalled())
    expect(mutateAsync.mock.calls[0][0].data).not.toHaveProperty('vin')
  })

  it('keeps Save disabled while the stored vehicle is read after a refusal', async () => {
    mutateAsync.mockRejectedValue({ status: 409, data: { code: 'VEHICLE_FIELD_CONFLICT' } })
    let answer: (current: Vehicle) => void = () => undefined
    vi.mocked(vehiclesApi.requestVehicleJson).mockReturnValue(new Promise<Vehicle>((resolve) => { answer = resolve }))
    render(dialog(vehicle({ vin: null })))
    type('Zweier', 'Vierer')

    save()

    const button = screen.getByRole('button', { name: deVehicles.dialog.saveChanges })
    await waitFor(() => expect(vehiclesApi.requestVehicleJson).toHaveBeenCalled())
    expect(button).toBeDisabled()
    answer(vehicle({ vin: null, model: 'Dreier' }))
    await waitFor(() => expect(button).toBeEnabled())
  })

  it('says that the owner is excluded from overwriting when it conflicts with another field', async () => {
    mutateAsync.mockRejectedValue({ status: 409, data: { code: 'VEHICLE_FIELD_CONFLICT' } })
    const { VehicleFieldConflictNotice } = await import('./VehicleFieldConflictNotice')
    render(
      <VehicleFieldConflictNotice
        conflict={{
          message: 'x',
          rows: [
            { field: 'model', mine: 'Vierer', theirs: 'Dreier' },
            { field: 'customer_id', mine: null, theirs: null },
          ],
        }}
      />,
    )

    expect(screen.getByTestId('vehicle-field-conflict')).toHaveTextContent(deVehicles.dialog.conflict.overwriteExceptOwner)
    expect(screen.queryByText(deVehicles.dialog.conflict.overwrite)).not.toBeInTheDocument()
  })
})
