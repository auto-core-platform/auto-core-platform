import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi, beforeEach } from 'vitest'
import { QuickRegisterDialog, toRegisterPayload } from './QuickRegisterDialog'
import * as workshopApi from '@/api/workshop'
import { expectFieldErrorLinked, expectFieldValid } from '@/test/form-a11y'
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
    expectFieldValid(screen.getByLabelText(qr.year))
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

    function setup(onUse = vi.fn()) {
      const mutate = vi.fn((data, opts) => {
        if (data.confirmOwnerChange) opts.onSuccess()
        else opts.onError(conflict())
      })
      ;(workshopApi.useRegisterIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
        mutate,
        isPending: false,
      })
      const onOpenChange = vi.fn()
      render(<QuickRegisterDialog open onOpenChange={onOpenChange} onUseExistingVehicle={onUse} />)
      fillRequired()
      fireEvent.click(screen.getByRole('button', { name: qr.register }))
      return { mutate, onUse, onOpenChange }
    }

    it('shows the existing vehicle with its owner before anything is changed', async () => {
      const { mutate } = setup()

      const panel = await screen.findByTestId('quick-register-existing')
      expect(panel).toHaveTextContent('VW Golf VII, W-12345AB')
      expect(panel).toHaveTextContent('Max Mustermann')
      expect(mutate).toHaveBeenCalledTimes(1)
      expect(mutate.mock.calls[0][0]).not.toHaveProperty('confirmOwnerChange')
      expect(toast.error).not.toHaveBeenCalled()
    })

    it('uses the existing vehicle without a second request', async () => {
      const { mutate, onUse } = setup()
      fireEvent.click(await screen.findByRole('button', { name: qr.useExisting }))

      expect(onUse).toHaveBeenCalledWith({ id: 'v-golf', description: 'VW Golf VII (W-12345AB)', customerId: 'c-max' })
      expect(mutate).toHaveBeenCalledTimes(1)
    })

    it('changes the owner only on explicit confirmation', async () => {
      const { mutate } = setup()
      fireEvent.click(await screen.findByRole('button', { name: qr.changeOwner }))

      await waitFor(() => expect(mutate).toHaveBeenCalledTimes(2))
      expect(mutate.mock.calls[1][0]).toMatchObject({ confirmOwnerChange: true, vin: 'W0L0AHL4877000778' })
      expect(toast.success).toHaveBeenCalledWith(qr.success)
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
