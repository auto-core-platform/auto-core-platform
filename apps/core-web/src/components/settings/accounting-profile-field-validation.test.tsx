import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import { getSaveErrorMessage } from '@/lib/save-error-message'

import { LegalEntityAccountingProfileForm } from './LegalEntitiesSettingsTab'
import {
  keepSavedInvalidFields,
  profileSaveIndicatorStatus,
  useProfileFieldValidation,
} from './accounting-profile-field-validation'
import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'

const profileTexts = deSettings.legalEntities.profile
const accountLabel = profileTexts.purchaseExpenseAccount.label
const digits9 = profileTexts.fieldErrors.digits.replace('{{max}}', '9')

const updateMutateAsync = vi.fn()
let profileFixture: AccountingProfileRecord

vi.mock('@/api/site-admin', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/site-admin')>()
  return {
    ...actual,
    useAccountingProfile: () => ({ data: profileFixture, isLoading: false }),
    useUpdateAccountingProfile: () => ({ mutateAsync: updateMutateAsync }),
  }
})

const entity = {
  id: 'legal-entity-at',
  tenant_id: 'tenant-1',
  name: 'Beispiel GmbH',
  country_iso: 'AT',
  is_active: true,
} as unknown as LegalEntityRecord

function values(overrides: Record<string, unknown> = {}) {
  return {
    advisorNumber: '',
    clientNumber: '',
    accountLength: '4',
    defaultDebtorAccount: '',
    fiscalYearStartMonth: '1',
    chart: '',
    rzlFirmNumber: '',
    rzlSteuercodeVat20: '',
    rzlSteuercodeVat13: '',
    rzlSteuercodeVat10: '',
    purchaseExpenseAccount: '5000',
    stockAdjustmentStockAccount: '',
    stockAdjustmentAccount: '',
    datevPurchaseTax: {
      intraCommunity19: '19',
      intraCommunity7: '18',
      reverseCharge19: '94',
      reverseCharge7: '91',
      thirdCountryExpenseAccount: '',
    },
    ...overrides,
  }
}

const rejection = (...fields: string[]) =>
  Object.assign(new Error('x'), {
    status: 400,
    data: { code: 'VALIDATION_FAILED', field_issues: fields.map((field) => ({ field, code: 'invalid_format' })) },
  })

beforeEach(() => {
  profileFixture = {
    id: 'profile-1',
    legal_entity_id: entity.id,
    version: 1,
    is_enabled: false,
    profile_code: 'ACP-RZL-AT-EUR-1',
    format_version: 'RZL-FIBU-IMPORT-ACP-DRAFT-1',
    chart: 'UGB',
    account_length: 4,
    advisor_number: null,
    client_number: null,
    fiscal_year_start_month: 1,
    default_debtor_account: '2000',
    serializer_params: { purchaseExpenseAccount: '5000' },
    serializer_released: false,
    export_missing_fields: [],
    mapping_rules: [],
    required_source_categories: [],
    optional_source_categories: [],
    mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
  } as unknown as AccountingProfileRecord
  updateMutateAsync.mockReset()
  updateMutateAsync.mockResolvedValue({ ...profileFixture, version: 2 })
  vi.useFakeTimers()
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
const passDebounce = () => act(() => vi.advanceTimersByTimeAsync(1000))

describe('AUT-2896: accounting profile field validation', () => {
  it.each(['abc', '12a'])('explains %s at the expense account and sends nothing', async (value) => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(accountLabel, value)
    await passDebounce()

    const input = screen.getByLabelText(accountLabel)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(digits9)
    expect(updateMutateAsync).not.toHaveBeenCalled()
  })

  it('saves another field while the invalid account keeps its saved value', async () => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(accountLabel, 'abc')
    type(profileTexts.fields.chart, 'EKR')
    await passDebounce()

    expect(updateMutateAsync).toHaveBeenCalledTimes(1)
    expect(updateMutateAsync.mock.calls[0][0]).toMatchObject({
      chart: 'EKR',
      serializerParams: { purchaseExpenseAccount: '5000' },
    })
  })

  it('clears the error and saves once the value is valid', async () => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(accountLabel, '12a')
    type(accountLabel, '1200')
    await passDebounce()

    expect(screen.getByLabelText(accountLabel)).not.toHaveAttribute('aria-invalid')
    expect(updateMutateAsync.mock.calls[0][0].serializerParams.purchaseExpenseAccount).toBe('1200')
  })

  it('marks the field the server refused until its value changes', async () => {
    updateMutateAsync.mockRejectedValue(rejection('serializerParams.purchaseExpenseAccount'))
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(accountLabel, '1200')
    await passDebounce()

    expect(screen.getByLabelText(accountLabel)).toHaveAccessibleDescription(profileTexts.fieldErrors.rejected)
    type(accountLabel, '1300')
    expect(screen.getByLabelText(accountLabel)).not.toHaveAttribute('aria-invalid')
  })

  it('names refused fields by their visible labels, never by API paths', () => {
    const { result } = renderHook(() => useProfileFieldValidation(values()))
    const paths = ['accountLength', 'mappingRules.0.revenueAccount', 'serializerParams.roundingAccount']
    let reported: unknown
    act(() => {
      reported = result.current.toFieldError(rejection(...paths), values())
    })

    const message = getSaveErrorMessage(reported)
    expect(message).toContain(profileTexts.fields.accountLength)
    expect(message).toContain(profileTexts.mappings.revenueAccount)
    expect(message).toContain(profileTexts.fieldErrors.otherField)
    for (const path of paths) expect(message).not.toContain(path)
  })

  it('leaves an error that names no field unchanged', () => {
    const { result } = renderHook(() => useProfileFieldValidation(values()))
    const error = new TypeError('Failed to fetch')

    expect(result.current.toFieldError(error, values())).toBe(error)
  })

  it.each([
    ['accountLength', '9'],
    ['fiscalYearStartMonth', '13'],
    ['rzlSteuercodeVat20', '2x'],
    ['stockAdjustmentAccount', '1234567890'],
    ['purchaseExpenseAccount', 'abc'],
  ])('never sends an invalid %s', (key, bad) => {
    const saved = values()
    expect(keepSavedInvalidFields(values({ [key]: bad }), saved)).toEqual(saved)
  })

  it('never sends an invalid DATEV key and lets a blank value through', () => {
    const saved = values()
    const datevPurchaseTax = { ...saved.datevPurchaseTax, intraCommunity19: 'ab' }

    expect(keepSavedInvalidFields(values({ datevPurchaseTax }), saved)).toEqual(saved)
    expect(keepSavedInvalidFields(values({ purchaseExpenseAccount: '' }), saved).purchaseExpenseAccount).toBe('')
  })

  it('does not report "saved" while a field shows an error', () => {
    expect(profileSaveIndicatorStatus('saved', { field: 'x' })).toBe('invalid')
    expect(profileSaveIndicatorStatus('saving', { field: 'x' })).toBe('saving')
    expect(profileSaveIndicatorStatus('saved', {})).toBe('saved')
  })

  it('has every field error text in EN', () => {
    for (const key of Object.keys(profileTexts.fieldErrors) as Array<keyof typeof profileTexts.fieldErrors>) {
      expect(enSettings.legalEntities.profile.fieldErrors[key]).toBeTruthy()
      expect(enSettings.legalEntities.profile.fieldErrors[key]).not.toBe(profileTexts.fieldErrors[key])
    }
  })
})
