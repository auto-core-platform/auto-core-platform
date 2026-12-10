import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { QuickRegisterDialog, toRegisterPayload } from './QuickRegisterDialog'
import * as workshopApi from '@/api/workshop'
import { deWorkshop } from '@/test/de-workshop'

const qr = deWorkshop.quickRegister

vi.mock('@/api/workshop')
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const MAX = { id: 'cus-max', name: 'Max Mustermann' }
const mutate = vi.fn()

function fillVehicle() {
  const values: Record<string, string> = {
    [qr.vin]: 'WVWZZZ1KZAW000001', [qr.plate]: 'W-ZWEIT', [qr.make]: 'VW', [qr.model]: 'Golf', [qr.year]: '2022',
  }
  for (const [label, value] of Object.entries(values)) fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

describe('QuickRegisterDialog customer choice (AUT-1944)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    ;(workshopApi.useWorkshopSearch as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: undefined })
  })

  it('with a preselected customer sends customerId and no new-customer fields', async () => {
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} customer={MAX} />)

    expect(screen.getByTestId('quick-register-customer')).toHaveTextContent(MAX.name)
    expect(screen.queryByLabelText(qr.firstName)).not.toBeInTheDocument()
    fillVehicle()
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
    const payload = mutate.mock.calls[0][0]
    expect(payload.customerId).toBe(MAX.id)
    for (const key of ['firstName', 'lastName', 'email', 'phone']) expect(payload).not.toHaveProperty(key)
  })

  it('switches to a new customer and requires the names again', async () => {
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} customer={MAX} />)

    fireEvent.click(screen.getByRole('button', { name: qr.newCustomer }))
    fillVehicle()
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await screen.findAllByText(qr.required)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('picks an existing customer from the search', async () => {
    ;(workshopApi.useWorkshopSearch as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { data: { vehicles: [], customers: [{ id: MAX.id, first_name: 'Max', last_name: 'Mustermann', email: 'max@example.com' }] } },
    })
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: qr.existingCustomer }))
    fireEvent.change(screen.getByLabelText(qr.searchCustomer), { target: { value: 'Muster' } })
    fireEvent.click(await screen.findByRole('button', { name: /Max Mustermann/ }))
    fillVehicle()
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
    expect(mutate.mock.calls[0][0].customerId).toBe(MAX.id)
  })

  it('blocks the registration while no existing customer is chosen', async () => {
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: qr.existingCustomer }))
    fillVehicle()
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await screen.findByText(qr.customerRequired)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('toRegisterPayload drops customer fields when a customerId is given', () => {
    const payload = toRegisterPayload({ vin: 'V', plate: 'P', make: 'M', model: 'G', year: 2020, firstName: 'A', lastName: 'B', email: 'a@b.at' }, MAX.id)
    expect(payload).toEqual({ vin: 'V', plate: 'P', make: 'M', model: 'G', year: 2020, customerId: MAX.id })
  })
})
