import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import * as loanerApi from '@/api/loaner-vehicles'
import * as vehiclesApi from '@/api/vehicles'
import * as workshopApi from '@/api/workshop'
import { LoanerAddVehicleDialog } from './LoanerAddVehicleDialog'

vi.mock('@/api/loaner-vehicles')
vi.mock('@/api/vehicles')
vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const houseIbiza = {
  id: 'veh-ibiza',
  make: 'Seat',
  model: 'Ibiza',
  year: 2023,
  plate: 'W-HAUS 1',
  customer_id: null,
  customer: null,
}

describe('LoanerAddVehicleDialog', () => {
  const addToFleet = vi.fn()
  const createVehicle = vi.fn()
  const onOpenChange = vi.fn()

  function mockSearch(vehicles: unknown[]) {
    vi.mocked(workshopApi.useWorkshopSearch).mockReturnValue({
      data: { data: { vehicles, customers: [] } },
    } as unknown as ReturnType<typeof workshopApi.useWorkshopSearch>)
  }

  beforeEach(() => {
    addToFleet.mockResolvedValue({})
    createVehicle.mockResolvedValue({ id: 'veh-new', make: 'Skoda', model: 'Fabia', year: 2024 })
    mockSearch([])
    vi.mocked(loanerApi.useCreateLoanerVehicle).mockReturnValue({
      mutateAsync: addToFleet,
      isPending: false,
    } as unknown as ReturnType<typeof loanerApi.useCreateLoanerVehicle>)
    vi.mocked(vehiclesApi.useCreateVehicle).mockReturnValue({
      mutateAsync: createVehicle,
      isPending: false,
    } as unknown as ReturnType<typeof vehiclesApi.useCreateVehicle>)
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  function renderDialog() {
    return render(<LoanerAddVehicleDialog open onOpenChange={onOpenChange} />)
  }

  it('refuses to save without a selected vehicle', () => {
    renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(toast.error).toHaveBeenCalledWith('Fahrzeug und Anzeigename sind erforderlich')
    expect(addToFleet).not.toHaveBeenCalled()
  })

  it('shows the already-in-fleet reason at the vehicle field, not as a toast (AUT-2518)', async () => {
    mockSearch([houseIbiza])
    addToFleet.mockRejectedValueOnce({
      status: 409,
      data: {
        statusCode: 409,
        code: 'LOANER_VEHICLE_ALREADY_IN_FLEET',
        message: 'This vehicle is already in the loaner fleet.',
        displayName: 'Haus Ibiza',
      },
    })
    renderDialog()

    fireEvent.click(await screen.findByRole('button', { name: /Seat Ibiza/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/bereits in der Ersatzwagen-Flotte/)
    expect(screen.getByLabelText('Fahrzeug suchen')).toHaveAttribute('aria-invalid', 'true')
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('clears the already-in-fleet reason when the dialog is closed and reopened (AUT-2518)', async () => {
    mockSearch([houseIbiza])
    addToFleet.mockRejectedValueOnce({
      status: 409,
      data: { statusCode: 409, code: 'LOANER_VEHICLE_ALREADY_IN_FLEET', message: 'dup' },
    })
    const { rerender } = renderDialog()

    fireEvent.click(await screen.findByRole('button', { name: /Seat Ibiza/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))
    await screen.findByRole('alert')

    rerender(<LoanerAddVehicleDialog open={false} onOpenChange={onOpenChange} />)
    rerender(<LoanerAddVehicleDialog open onOpenChange={onOpenChange} />)

    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByLabelText('Fahrzeug suchen')).not.toHaveAttribute('aria-invalid')
  })

  it('retries only the fleet add, not the vehicle creation, after a failed add', async () => {
    addToFleet.mockRejectedValueOnce(new Error('refused'))
    renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Neues Hausfahrzeug anlegen' }))
    fireEvent.change(screen.getByLabelText('Marke'), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText('Modell'), { target: { value: 'Fabia' } })
    fireEvent.change(screen.getByLabelText('Baujahr'), { target: { value: '2024' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Speichern fehlgeschlagen'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByText(/Ausgewählt: 2024 Skoda Fabia/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Ersatzfahrzeug hinzugefügt'))
    expect(createVehicle).toHaveBeenCalledTimes(1)
    expect(addToFleet).toHaveBeenCalledTimes(2)
    expect(addToFleet).toHaveBeenLastCalledWith({ vehicleId: 'veh-new', displayName: 'Skoda Fabia' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('clears a name prefilled from a search hit when switching to a new vehicle', () => {
    mockSearch([houseIbiza])
    renderDialog()

    fireEvent.change(screen.getByLabelText('Fahrzeug suchen'), { target: { value: 'W-' } })
    fireEvent.click(screen.getByRole('button', { name: /Seat Ibiza/ }))
    expect(screen.getByLabelText('Anzeigename')).toHaveValue('Seat Ibiza')

    fireEvent.click(screen.getByRole('button', { name: 'Neues Hausfahrzeug anlegen' }))

    expect(screen.getByLabelText('Anzeigename')).toHaveValue('')
  })
})
