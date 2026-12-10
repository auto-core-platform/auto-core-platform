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

const customerGolf = {
  id: 'veh-golf',
  make: 'VW',
  model: 'Golf',
  year: 2019,
  plate: 'W-12345AB',
  customer_id: 'cust-max',
  customer: { id: 'cust-max' },
}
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
    createVehicle.mockResolvedValue({ id: 'veh-new' })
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

  it('offers no customer vehicle for selection and names how many are hidden', async () => {
    mockSearch([customerGolf])
    renderDialog()

    fireEvent.change(screen.getByLabelText('Fahrzeug suchen'), { target: { value: 'W-12345' } })

    await waitFor(() => expect(screen.getByText('Kein Hausfahrzeug gefunden.')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /W-12345AB/ })).not.toBeInTheDocument()
    expect(screen.getByTestId('loaner-customer-vehicles-hidden')).toHaveTextContent('1 Kundenfahrzeug ausgeblendet')
  })

  it('selects and saves a house vehicle found next to a customer vehicle', async () => {
    mockSearch([customerGolf, houseIbiza])
    renderDialog()

    fireEvent.change(screen.getByLabelText('Fahrzeug suchen'), { target: { value: 'W-' } })
    fireEvent.click(screen.getByRole('button', { name: /Seat Ibiza/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() =>
      expect(addToFleet).toHaveBeenCalledWith({ vehicleId: 'veh-ibiza', displayName: 'Seat Ibiza' }),
    )
    expect(toast.success).toHaveBeenCalled()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('refuses to save without a selected vehicle', () => {
    renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(toast.error).toHaveBeenCalled()
    expect(addToFleet).not.toHaveBeenCalled()
  })

  it('creates a new house vehicle and adds it to the fleet', async () => {
    renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Neues Hausfahrzeug anlegen' }))
    fireEvent.change(screen.getByLabelText('Kennzeichen'), { target: { value: 'W-NEU 1' } })
    fireEvent.change(screen.getByLabelText('Marke'), { target: { value: 'Skoda' } })
    fireEvent.change(screen.getByLabelText('Modell'), { target: { value: 'Fabia' } })
    fireEvent.change(screen.getByLabelText('Baujahr'), { target: { value: '2024' } })
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() =>
      expect(addToFleet).toHaveBeenCalledWith({ vehicleId: 'veh-new', displayName: 'Skoda Fabia' }),
    )
    expect(createVehicle).toHaveBeenCalledWith({
      make: 'Skoda',
      model: 'Fabia',
      year: 2024,
      plate: 'W-NEU 1',
      vin: undefined,
    })
  })

  it('shows field errors and creates nothing when the new vehicle is incomplete', () => {
    renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Neues Hausfahrzeug anlegen' }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    expect(screen.getAllByText('Pflichtfeld')).toHaveLength(2)
    expect(screen.getByText('Jahr zwischen 1900 und 2100')).toBeInTheDocument()
    expect(createVehicle).not.toHaveBeenCalled()
    expect(addToFleet).not.toHaveBeenCalled()
  })

  it('keeps the dialog open and reports the server refusal', async () => {
    mockSearch([houseIbiza])
    addToFleet.mockRejectedValue(new Error('refused'))
    renderDialog()

    fireEvent.change(screen.getByLabelText('Fahrzeug suchen'), { target: { value: 'W-' } })
    fireEvent.click(screen.getByRole('button', { name: /Seat Ibiza/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Speichern' }))

    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(onOpenChange).not.toHaveBeenCalledWith(false)
  })
})
