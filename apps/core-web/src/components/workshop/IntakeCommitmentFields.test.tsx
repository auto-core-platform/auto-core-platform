import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { useCustomer } from '@/api/customers'
import type { CustomerPhoneNumber } from '@/lib/phone-digits'
import { deWorkshop } from '@/test/de-workshop'
import { registerGermanUiForTests } from '@/test/german-ui'
import { IntakeCommitmentFields, useIntakeCommitments, type IntakeCommitmentPayload } from './IntakeCommitmentFields'

vi.mock('@/api/customers')
registerGermanUiForTests()

const copy = deWorkshop.startService
const MOBILE: CustomerPhoneNumber = { phone: '0664 1000001', kind: 'MOBILE', note: null }
const WORK: CustomerPhoneNumber = { phone: '0316 555123', kind: 'WORK', note: 'ab 17 Uhr' }

function renderFields(phone_numbers: CustomerPhoneNumber[]) {
  vi.mocked(useCustomer).mockReturnValue({ data: { phone: MOBILE.phone, phone_numbers } } as never)
  const onSubmit = vi.fn<(payload: IntakeCommitmentPayload | null) => void>()
  function Form() {
    const commitments = useIntakeCommitments('c1')
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit(commitments.build())
        }}
      >
        <IntakeCommitmentFields commitments={commitments} />
        <button type='submit'>submit</button>
      </form>
    )
  }
  render(<Form />)
  return onSubmit
}

describe('IntakeCommitmentFields callback number (AUT-4905)', () => {
  it('fills the field with the picked number, sends nothing by itself and keeps it as plain text', () => {
    const onSubmit = renderFields([MOBILE, WORK])
    expect(screen.getByLabelText(copy.callbackPhone)).toHaveValue(MOBILE.phone)
    fireEvent.click(screen.getByRole('button', { name: /0316 555123.*Arbeit, ab 17 Uhr/ }))

    expect(screen.getByLabelText(copy.callbackPhone)).toHaveValue(WORK.phone)
    expect(onSubmit).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'submit' }))
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ callbackPhone: WORK.phone }))
  })

  it('offers no pick buttons with one number', () => {
    renderFields([MOBILE])
    expect(screen.getByLabelText(copy.callbackPhone)).toHaveValue(MOBILE.phone)
    expect(screen.queryByRole('group', { name: copy.callbackPhonePick })).not.toBeInTheDocument()
  })
})
