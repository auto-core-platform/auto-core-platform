import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RegistrationDocumentReview } from './RegistrationDocumentReview'
import { deWorkshop } from '@/test/de-workshop'

const handOver = vi.hoisted(() => ({ ending: [] as unknown[] }))
vi.mock('@/pages/vehicles/use-hand-over', () => ({ useHandOver: () => handOver }))
vi.mock('@/api/vehicles', () => ({ useVehicle: () => ({ data: undefined }) }))

const baseIntake = {
  id: 'intake-1',
  state: 'APPLIED',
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

describe('RegistrationDocumentReview', () => {
  afterEach(() => {
    cleanup()
  })

  it('has no own order button: the dialog footer creates the order once confirmed (AUT-3910)', () => {
    render(
      <RegistrationDocumentReview
        intake={baseIntake}
        onApply={vi.fn()}
        onContinueCheckIn={vi.fn()}
        onAbort={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })

  it('continues check-in without creating another order when one is linked', () => {
    const onContinueCheckIn = vi.fn()
    render(
      <RegistrationDocumentReview
        intake={{ ...baseIntake, appliedWorkshopOrderId: 'order-existing' }}
        onApply={vi.fn()}
        onContinueCheckIn={onContinueCheckIn}
        onAbort={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    fireEvent.click(
      screen.getByRole('button', { name: deWorkshop.registrationReview.continueCheckIn }),
    )

    expect(onContinueCheckIn).toHaveBeenCalledWith('order-existing')
  })

  it('lists what a holder correction ends and sends what is kept (AUT-4697)', () => {
    handOver.ending = [{ id: 'party-bill', role: 'BILL_TO', customer: { type: 'COMPANY', company_name: 'Arbeitgeber' } }]
    const onApply = vi.fn().mockResolvedValue(undefined)
    render(
      <RegistrationDocumentReview
        intake={{
          ...baseIntake,
          state: 'AWAITING_REVIEW',
          matchSnapshot: {
            cases: ['OWNERSHIP_CONFLICT', 'EXISTING_VEHICLE'],
            customers: [{ id: 'cust-new' }],
            vehicles: [{ id: 'veh-1', customerId: 'cust-old' }],
          },
        }}
        onApply={onApply}
        onContinueCheckIn={vi.fn()}
        onAbort={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(screen.getByTestId('handover-parties')).toHaveTextContent('Arbeitgeber')
    fireEvent.click(screen.getByRole('checkbox', { name: /Arbeitgeber/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: deWorkshop.registrationReview.ownershipConfirm }))
    fireEvent.click(screen.getByRole('button', { name: deWorkshop.registrationReview.confirmIdentity }))

    expect(onApply).toHaveBeenCalledWith(
      expect.objectContaining({
        ownershipCorrection: {
          expectedCustomerId: 'cust-old',
          nextCustomerId: 'cust-new',
          keepPartyIds: ['party-bill'],
        },
      }),
    )
    handOver.ending = []
  })

  it('names the company of each customer to choose from (AUT-3687)', () => {
    const customers = [
      { id: 'c-1', firstName: 'Max', lastName: 'Mustermann', companyName: 'Leitner Bau GmbH' },
      { id: 'c-2', firstName: 'Max', lastName: 'Mustermann', companyName: null },
    ]
    render(
      <RegistrationDocumentReview
        intake={{ ...baseIntake, state: 'AWAITING_REVIEW', matchSnapshot: { cases: [], customers, vehicles: [] } }}
        onApply={vi.fn()}
        onContinueCheckIn={vi.fn()}
        onAbort={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    expect(screen.getByRole('radio', { name: 'Leitner Bau GmbH (Max Mustermann)' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Max Mustermann' })).toBeInTheDocument()
  })
})
