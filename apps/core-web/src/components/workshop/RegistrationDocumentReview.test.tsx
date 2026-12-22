import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RegistrationDocumentReview } from './RegistrationDocumentReview'
import { deWorkshop } from '@/test/de-workshop'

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
})
