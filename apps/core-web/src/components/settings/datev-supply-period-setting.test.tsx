import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { registerGermanUiForTests } from '@/test/german-ui'
import type { AccountingProfileRecord } from '@/api/site-admin'
import { createMockAccountingProfile } from '../../../e2e/utils/mock-factories'
import deSettings from '../../../../../locales/de/settings.json'
import { DatevSupplyPeriodSetting } from './datev-supply-period-setting'
import {
  buildProfileUpdatePayload,
  DATEV_PROFILE_CODE,
  toProfileFormState,
} from './legal-entities/accounting-profile-state'

registerGermanUiForTests()

const texts = deSettings.legalEntities.profile.datev.supplyPeriod

describe('AUT-4535: DATEV date of supply setting', () => {
  it('shows the label with the tax office note and reports a click', () => {
    const onChange = vi.fn()
    render(<DatevSupplyPeriodSetting checked={false} onChange={onChange} />)

    const checkbox = screen.getByRole('checkbox', { name: texts.label })
    expect(checkbox).not.toBeChecked()
    expect(checkbox).toHaveAccessibleDescription(texts.note)

    fireEvent.click(checkbox)

    expect(onChange).toHaveBeenCalledWith(true)
  })

  it('is off for a profile without the switch and sends the chosen value when saving', () => {
    const profile = createMockAccountingProfile({
      profile_code: DATEV_PROFILE_CODE,
      serializer_params: {},
    })
    const form = toProfileFormState(profile)
    expect(form.datevSupplyPeriod).toBe(false)

    const payload = buildProfileUpdatePayload('le-1', 1, { ...form, datevSupplyPeriod: true })

    expect(payload.serializerParams?.datev?.writeSupplyPeriod).toBe(true)
  })

  it('keeps a stored switch on', () => {
    const profile: AccountingProfileRecord = {
      ...createMockAccountingProfile({ profile_code: DATEV_PROFILE_CODE }),
      serializer_params: { datev: { writeSupplyPeriod: true } },
    }

    expect(toProfileFormState(profile).datevSupplyPeriod).toBe(true)
  })
})
