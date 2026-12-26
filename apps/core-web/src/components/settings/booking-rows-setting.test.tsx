import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { AccountingProfileRecord } from '@/api/site-admin'
import { createMockAccountingProfile } from '../../../e2e/utils/mock-factories'
import deSettings from '../../../../../locales/de/settings.json'
import { BookingRowsSetting } from './booking-rows-setting'
import {
  buildProfileUpdatePayload,
  DATEV_PROFILE_CODE,
  toProfileFormState,
} from './legal-entities/accounting-profile-state'

registerGermanUiForTests()

const texts = deSettings.legalEntities.profile.bookingRows

describe('AUT-2904: booking rows setting', () => {
  it('shows the switch with the grouping note and reports a click', () => {
    const onChange = vi.fn()
    render(<BookingRowsSetting profileCode={DATEV_PROFILE_CODE} checked={false} onChange={onChange} />)

    const checkbox = screen.getByRole('checkbox', { name: texts.label })
    expect(checkbox).not.toBeChecked()
    expect(checkbox).toHaveAccessibleDescription(texts.note)

    fireEvent.click(checkbox)

    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('is hidden while no accounting system is selected', () => {
    render(<BookingRowsSetting profileCode="" checked={false} onChange={vi.fn()} />)

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('is off by default and sends the chosen value when saving, on and off', () => {
    const form = toProfileFormState(
      createMockAccountingProfile({ profile_code: DATEV_PROFILE_CODE, serializer_params: {} }),
    )
    expect(form.bookingRowsPerLine).toBe(false)

    for (const bookingRowsPerLine of [true, false]) {
      const payload = buildProfileUpdatePayload('le-1', 1, { ...form, bookingRowsPerLine })
      expect(payload.serializerParams?.bookingRowsPerLine).toBe(bookingRowsPerLine)
    }
  })

  it('keeps a stored switch on', () => {
    const profile: AccountingProfileRecord = {
      ...createMockAccountingProfile({ profile_code: DATEV_PROFILE_CODE }),
      serializer_params: { bookingRowsPerLine: true },
    }

    expect(toProfileFormState(profile).bookingRowsPerLine).toBe(true)
  })
})
