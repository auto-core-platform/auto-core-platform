import { describe, expect, it } from 'vitest'
import type { AccountingProfileRecord } from '@/api/site-admin'
import { buildProfileUpdatePayload, toProfileFormState } from './accounting-profile-state'

const profile = {
  profile_code: 'ACP-RZL-AT-EUR-1',
  format_version: 'RZL-FIBU-IMPORT-ACP-DRAFT-1',
  mapping_rules: [],
  serializer_params: { rzl: { firmNumber: 'FN-1', steuercodes: { vat20: '20', export: '43' } } },
  account_length: 4,
  fiscal_year_start_month: 1,
  is_enabled: false,
} as unknown as AccountingProfileRecord

describe('tax case Steuercodes of the RZL profile (AUT-3330)', () => {
  it('shows the stored codes and saves typed ones, blank ones as not set', () => {
    const form = toProfileFormState(profile)
    expect(form.rzlTaxCaseSteuercodes).toMatchObject({ export: '43', icSupply: '' })

    const payload = buildProfileUpdatePayload('le-1', 1, {
      ...form,
      rzlTaxCaseSteuercodes: { ...form.rzlTaxCaseSteuercodes, icSupply: '41' },
    })

    expect(payload.serializerParams).toMatchObject({
      rzl: { steuercodes: { vat20: '20', export: '43', icSupply: '41', reverseCharge: null } },
    })
  })
})
