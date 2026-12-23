import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as customersApi from '@/api/customers'
import { toast } from 'sonner'
import { RegistrationDocumentIntakeStep } from './RegistrationDocumentIntakeStep'
import { deWorkshop } from '@/test/de-workshop'

vi.mock('@/api/workshop')
vi.mock('@/api/customers', () => ({ useCustomer: vi.fn(), useUpdateCustomer: vi.fn() }))
vi.mock('@/components/customers/OverdueInvoicesHint', () => ({
  IntakePaymentHint: ({ customer }: { customer: { id: string } | null }) => (customer ? <span data-testid="payment-hint">{customer.id}</span> : null),
}))
vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const appliedIntake = {
  id: 'intake-1',
  state: 'APPLIED',
  appliedWorkshopOrderId: 'order-1',
  evidence: {
    documentKind: 'AT_ZULASSUNGSSCHEIN',
    warnings: [],
    fields: {
      holder: {
        raw: null,
        normalized: { firstName: 'Max', lastName: 'Mustermann' },
        uncertainty: 0.1,
      },
    },
  },
  matchSnapshot: { cases: [], customers: [], vehicles: [] },
}

describe('RegistrationDocumentIntakeStep', () => {
  const onOrderCreated = vi.fn()
  const createOrder = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    createOrder.mockReset()
    ;(customersApi.useCustomer as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: undefined })
    ;(customersApi.useUpdateCustomer as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({}),
      isPending: false,
    })
    ;(workshopApi.useCreateRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
      data: appliedIntake,
    })
    ;(workshopApi.useRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: appliedIntake,
    })
    ;(workshopApi.useApplyRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    ;(workshopApi.useRegistrationIntakeOrder as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: createOrder,
      isPending: false,
    })
    ;(workshopApi.useAbortRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
    ;(workshopApi.useDeleteRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn(),
      isPending: false,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('opens check-in for an existing intake order without calling the order endpoint', async () => {
    render(
      <RegistrationDocumentIntakeStep
        odometer="12000"
        fuelLevel="50"
        notes=""
        onOrderCreated={onOrderCreated}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', { name: deWorkshop.registrationReview.continueCheckIn }),
    )

    await waitFor(() => {
      expect(onOrderCreated).toHaveBeenCalledWith('order-1')
    })
    expect(createOrder).not.toHaveBeenCalled()
  })
  it('keeps "Check-in starten" disabled until the holder customer has Straße, PLZ and Ort (AUT-2479)', async () => {
    const holderIntake = { ...appliedIntake, appliedWorkshopOrderId: null, appliedCustomerId: 'cus-holder' }
    ;(workshopApi.useRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: holderIntake })
    const update = vi.fn().mockResolvedValue({})
    ;(customersApi.useUpdateCustomer as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: update,
      isPending: false,
    })
    ;(customersApi.useCustomer as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { id: 'cus-holder', type: 'PRIVATE', first_name: 'Max', last_name: 'Mustermann', address_street: null, address_zip: null, address_city: null, address_country: null },
    })
    render(<RegistrationDocumentIntakeStep odometer="12000" fuelLevel="50" notes="" onOrderCreated={onOrderCreated} />)

    const start = screen.getByRole('button', { name: deWorkshop.registrationReview.startCheckIn })
    expect(start).toBeDisabled()
    expect(screen.getByTestId('intake-blocked-reason')).toHaveTextContent('Straße, PLZ, Ort')
    expect(screen.getByTestId('intake-customer-completion')).toBeInTheDocument()
    expect(screen.getByTestId('payment-hint')).toHaveTextContent('cus-holder')

    fireEvent.change(screen.getByLabelText(/Straße/), { target: { value: 'Hauptstraße 1' } })
    fireEvent.change(screen.getByLabelText(/PLZ/), { target: { value: '1010' } })
    fireEvent.change(screen.getByLabelText(/^Ort/), { target: { value: 'Wien' } })
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.orderIntake.completeCustomer.save }))

    await waitFor(() => expect(start).toBeEnabled())
    expect(update).toHaveBeenCalledWith({
      id: 'cus-holder',
      data: { address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
    })
    expect(screen.queryByTestId('intake-blocked-reason')).not.toBeInTheDocument()
  })

  it.each(['', '999'])('asks for the fuel level instead of sending a made-up one (AUT-3920, typed "%s")', async (fuelLevel) => {
    const openIntake = { ...appliedIntake, appliedWorkshopOrderId: null }
    ;(workshopApi.useRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: openIntake })
    render(<RegistrationDocumentIntakeStep odometer="12000" fuelLevel={fuelLevel} notes="" onOrderCreated={onOrderCreated} />)

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.registrationReview.startCheckIn }))

    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deWorkshop.registrationIntake.toastFuelRequired))
    expect(createOrder).not.toHaveBeenCalled()
  })

  it('sends exactly the typed fuel level, also 0 (AUT-3920)', async () => {
    const openIntake = { ...appliedIntake, appliedWorkshopOrderId: null }
    ;(workshopApi.useRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({ data: openIntake })
    createOrder.mockResolvedValue({ workshopOrderId: 'order-2' })
    render(<RegistrationDocumentIntakeStep odometer="12000" fuelLevel="0" notes="" onOrderCreated={onOrderCreated} />)

    fireEvent.click(screen.getByRole('button', { name: deWorkshop.registrationReview.startCheckIn }))

    await waitFor(() => expect(onOrderCreated).toHaveBeenCalledWith('order-2'))
    expect(createOrder).toHaveBeenCalledWith({ id: 'intake-1', odometer: 12000, fuelLevel: 0, notes: undefined })
  })
})
