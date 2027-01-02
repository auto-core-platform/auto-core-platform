import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as workshopApi from '@/api/workshop'
import * as customersApi from '@/api/customers'
import { RegistrationDocumentIntakeStep } from './RegistrationDocumentIntakeStep'
import { deWorkshop } from '@/test/de-workshop'
import { toast } from 'sonner'

vi.mock('@/components/customers/use-company-country', () => ({ useCompanyCountry: () => 'AT' }))
vi.mock('@/api/workshop')
vi.mock('./RegistrationDocumentReview', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./RegistrationDocumentReview')>()
  return {
    RegistrationDocumentReview: (props: Parameters<typeof actual.RegistrationDocumentReview>[0]) => (
      <>
        <button type="button" onClick={() => void props.onApply({} as never)}>
          apply stub
        </button>
        <actual.RegistrationDocumentReview {...props} />
      </>
    ),
  }
})
vi.mock('@/api/customers', () => ({ useCustomer: vi.fn(), useUpdateCustomer: vi.fn() }))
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
  const onContinueCheckIn = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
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

  it('opens check-in for an existing intake order', async () => {
    render(
      <RegistrationDocumentIntakeStep onTargetChange={vi.fn()} onContinueCheckIn={onContinueCheckIn} />,
    )

    fireEvent.click(
      screen.getByRole('button', { name: deWorkshop.registrationReview.continueCheckIn }),
    )

    await waitFor(() => {
      expect(onContinueCheckIn).toHaveBeenCalledWith('order-1')
    })
  })
  it('reports the confirmed customer and vehicle as order target and withdraws it on leaving (AUT-3910)', () => {
    ;(workshopApi.useRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { ...appliedIntake, appliedWorkshopOrderId: null, appliedCustomerId: 'cus-holder', appliedVehicleId: 'veh-holder' },
    })
    const onTargetChange = vi.fn()
    const view = render(<RegistrationDocumentIntakeStep onTargetChange={onTargetChange} onContinueCheckIn={onContinueCheckIn} />)

    expect(onTargetChange).toHaveBeenLastCalledWith({ intakeId: 'intake-1', customerId: 'cus-holder', vehicleId: 'veh-holder' })
    view.unmount()
    expect(onTargetChange).toHaveBeenLastCalledWith(null)
  })

  it('names the fields a corrected holder cleared (AUT-4284)', async () => {
    ;(workshopApi.useApplyRegistrationIntake as unknown as ReturnType<typeof vi.fn>).mockReturnValue({
      mutateAsync: vi.fn().mockResolvedValue({ cleared_custom_fields: [{ key: 'flotte', label: 'Flottennummer', label_en: null }] }),
      isPending: false,
    })
    render(<RegistrationDocumentIntakeStep onTargetChange={vi.fn()} onContinueCheckIn={onContinueCheckIn} />)

    fireEvent.click(screen.getByRole('button', { name: 'apply stub' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(deWorkshop.registrationIntake.toastConfirmed, { description: 'Geleerte Felder: Flottennummer', duration: 10_000 }))
  })
})

