import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { QuickRegisterDialog, toRegisterPayload } from './QuickRegisterDialog'
import { parseExistingVehicle } from './QuickRegisterExistingVehicle'
import * as workshopApi from '@/api/workshop'
import { expectFieldErrorLinked } from '@/test/form-a11y'
import { toast } from 'sonner'
import { createHttpError } from '@/lib/error-utils'
import { deWorkshop } from '@/test/de-workshop'

const qr = deWorkshop.quickRegister

vi.mock('@/api/workshop')
vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

describe('QuickRegisterDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate: vi.fn(),
      isPending: false,
    })
  })

  it('links each required-field error to the input it describes', async () => {
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)

    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await screen.findAllByText(qr.required)
    for (const label of [qr.vin, qr.plate, qr.make, qr.model, qr.firstName, qr.lastName]) {
      expectFieldErrorLinked(screen.getByLabelText(label), qr.required)
    }
    expectFieldErrorLinked(screen.getByLabelText(qr.year), qr.yearRequired)
  })

  it('is full screen on a phone with the primary action outside the scroll region', () => {
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)

    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('max-sm:h-dvh')
    const submit = screen.getByRole('button', { name: qr.register })
    expect(submit).toHaveAttribute('form', 'quick-register-form')
    expect(dialog.querySelector('.dialog-body')?.contains(submit)).toBe(false)
    expect(dialog.querySelector('.grid')).toHaveClass('grid-cols-1', 'sm:grid-cols-2')
  })

  function fillRequired() {
    const values: Record<string, string> = {
      [qr.vin]: 'W0L0AHL4877000778',
      [qr.plate]: 'W-778NEU',
      [qr.make]: 'Opel',
      [qr.model]: 'Astra',
      [qr.year]: '2015',
      [qr.firstName]: 'Erika',
      [qr.lastName]: 'Neukundin',
    }
    for (const [label, value] of Object.entries(values)) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } })
    }
  }

  it('registers without an email and never sends an empty string', async () => {
    const mutate = vi.fn()
    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate,
      isPending: false,
    })
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
    const payload = mutate.mock.calls[0][0]
    expect(payload).not.toHaveProperty('email')
    expect(payload).not.toHaveProperty('phone')
    expect(payload.firstName).toBe('Erika')
  })

  it('shows an invalid email at the field and keeps the input', async () => {
    const mutate = vi.fn()
    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate,
      isPending: false,
    })
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)
    fillRequired()
    fireEvent.change(screen.getByLabelText(qr.email), { target: { value: 'max@' } })
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await screen.findByText(qr.emailInvalid)
    expectFieldErrorLinked(screen.getByLabelText(qr.email), qr.emailInvalid)
    expect(screen.getByLabelText(qr.email)).toHaveValue('max@')
    expect(screen.getByLabelText(qr.vin)).toHaveValue('W0L0AHL4877000778')
    expect(mutate).not.toHaveBeenCalled()
  })

  it('maps a server email rejection to the email field instead of a toast', async () => {
    const mutate = vi.fn((_data, opts) =>
      opts.onError(
        createHttpError('x', 400, { message: ['email must be an email'], code: 'HTTP_400' }),
      ),
    )
    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate,
      isPending: false,
    })
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await screen.findByText(qr.emailInvalid)
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('toasts other failures', async () => {
    const mutate = vi.fn((_data, opts) => opts.onError(createHttpError('x', 500)))
    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutate,
      isPending: false,
    })
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)
    fillRequired()
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(qr.error))
  })

  describe('existing VIN (409 VEHICLE_ALREADY_EXISTS)', () => {
    const conflict = () =>
      createHttpError('x', 409, {
        code: 'VEHICLE_ALREADY_EXISTS',
        vehicleId: 'v-golf',
        plate: 'W-12345AB',
        make: 'VW',
        model: 'Golf VII',
        ownerName: 'Max Mustermann',
        ownerCustomerId: 'c-max',
      })

    function setup() {
      const mutate = vi.fn((data, opts) => {
        if (data.confirmOwnerChange) opts.onSuccess()
        else opts.onError(conflict())
      })
      ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutate,
        isPending: false,
      })
      render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)
      fillRequired()
      fireEvent.click(screen.getByRole('button', { name: qr.register }))
      return mutate
    }

    it('withdraws the panel when a field is edited after the 409', async () => {
      const mutate = setup()
      await screen.findByTestId('quick-register-existing')
      // An edit withdraws the panel, so the owner of the old values can no longer be confirmed.
      fireEvent.change(screen.getByLabelText(qr.lastName), { target: { value: 'Anders' } })
      await waitFor(() => expect(screen.queryByTestId('quick-register-existing')).toBeNull())
      expect(mutate).toHaveBeenCalledTimes(1)
    })
  })

  describe('parseExistingVehicle', () => {
    it('ignores other errors and bodies without a vehicle id', () => {
      expect(parseExistingVehicle(createHttpError('x', 409, { code: 'HTTP_409' }))).toBeNull()
      expect(parseExistingVehicle(createHttpError('x', 409, { code: 'VEHICLE_ALREADY_EXISTS' }))).toBeNull()
      expect(parseExistingVehicle(new Error('x'))).toBeNull()
    })
  })
})

describe('toRegisterPayload', () => {
  it('drops blank email/phone, trims and coerces year', () => {
    const out = toRegisterPayload({
      vin: 'v', plate: 'p', make: 'm', model: 'x', year: '2015' as unknown as number,
      email: '', phone: '  ',
    })
    expect(out).toEqual({ vin: 'v', plate: 'p', make: 'm', model: 'x', year: 2015 })
  })
})

describe('QuickRegisterDialog build year (AUT-1947)', () => {
  it('starts with an empty year and refuses saving without it', async () => {
    const mutate = vi.fn()
    ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)

    expect(screen.getByLabelText(qr.year)).toHaveValue(null)
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await screen.findByText(qr.yearRequired)
    expect(mutate).not.toHaveBeenCalled()
  })

  it('refuses a year above next year', async () => {
    render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)
    fireEvent.change(screen.getByLabelText(qr.year), { target: { value: '2099' } })
    fireEvent.click(screen.getByRole('button', { name: qr.register }))

    await screen.findByText(new RegExp(`^${qr.yearRange.split('{{')[0]}`))
  })

  describe('customer choice (AUT-1944)', () => {
    const max = { id: 'cus-max', first_name: 'Max', last_name: 'Mustermann', email: 'max@example.com' }
    const anna = { id: 'cus-anna', first_name: 'Anna', last_name: 'Muster', email: 'anna@example.com' }
    const search = (customers: unknown[]) =>
      (workshopApi.useWorkshopSearch as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: { data: { vehicles: [], customers } } })

    function fillVehicle() {
      for (const [label, value] of Object.entries({ [qr.vin]: 'WVWZZZ1KZAW000001', [qr.plate]: 'W-ZWEIT', [qr.make]: 'VW', [qr.model]: 'Golf', [qr.year]: '2022' })) {
        fireEvent.change(screen.getByLabelText(label), { target: { value } })
      }
    }

    async function pick(name: RegExp) {
      fireEvent.click(screen.getByRole('button', { name: qr.existingCustomer }))
      fireEvent.change(screen.getByLabelText(qr.searchCustomer), { target: { value: 'Muster' } })
      fireEvent.click(await screen.findByRole('button', { name }))
    }

    it('sends only the customerId of the customer picked from the search', async () => {
      const mutate = vi.fn()
      ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
      search([max])
      render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)

      await pick(/Max Mustermann/)
      fillVehicle()
      fireEvent.click(screen.getByRole('button', { name: qr.register }))

      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1))
      const payload = mutate.mock.calls[0][0]
      expect(payload.customerId).toBe('cus-max')
      expect(payload).not.toHaveProperty('firstName')
    })

    it('blocks the registration while no existing customer is chosen', async () => {
      const mutate = vi.fn()
      ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
      search([])
      render(<QuickRegisterDialog open onOpenChange={vi.fn()} />)

      fireEvent.click(screen.getByRole('button', { name: qr.existingCustomer }))
      fillVehicle()
      fireEvent.click(screen.getByRole('button', { name: qr.register }))

      await screen.findByText(qr.customerRequired)
      expect(mutate).not.toHaveBeenCalled()
    })

    it('requires the names again after switching a preselected customer to a new one', async () => {
      const mutate = vi.fn()
      ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
      search([])
      render(<QuickRegisterDialog open onOpenChange={vi.fn()} customer={{ id: max.id, name: 'Max Mustermann' }} />)

      fireEvent.click(screen.getByRole('button', { name: qr.newCustomer }))
      fillVehicle()
      fireEvent.click(screen.getByRole('button', { name: qr.register }))

      await screen.findAllByText(qr.required)
      expect(mutate).not.toHaveBeenCalled()
    })

    it('withdraws the 409 owner prompt when the customer changes, so the old customer is never resent', async () => {
      const mutate = vi.fn((_data, opts) => opts.onError(createHttpError('x', 409, {
        code: 'VEHICLE_ALREADY_EXISTS', vehicleId: 'v-golf', plate: 'W-1', make: 'VW', model: 'Golf', ownerName: 'Max Mustermann', ownerCustomerId: 'cus-max',
      })))
      ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ mutate, isPending: false })
      search([anna])
      render(<QuickRegisterDialog open onOpenChange={vi.fn()} customer={{ id: max.id, name: 'Max Mustermann' }} />)

      fillVehicle()
      fireEvent.click(screen.getByRole('button', { name: qr.register }))
      await screen.findByTestId('quick-register-existing')
      expect(mutate.mock.calls[0][0].customerId).toBe('cus-max')

      fireEvent.click(screen.getByRole('button', { name: qr.changeCustomer }))
      await waitFor(() => expect(screen.queryByTestId('quick-register-existing')).toBeNull())
      expect(mutate).toHaveBeenCalledTimes(1)
    })

    it('toRegisterPayload drops the customer fields when a customerId is given', () => {
      const payload = toRegisterPayload({ vin: 'V', plate: 'P', make: 'M', model: 'G', year: 2020, firstName: 'A', lastName: 'B', email: 'a@b.at' }, max.id)
      expect(payload).toEqual({ vin: 'V', plate: 'P', make: 'M', model: 'G', year: 2020, customerId: max.id })
    })
  })
})
