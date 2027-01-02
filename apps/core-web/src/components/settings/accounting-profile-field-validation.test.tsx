import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { AccountingMappingRule, AccountingProfileRecord, LegalEntityRecord } from '@/api/site-admin'
import { getSaveErrorMessage } from '@/lib/save-error-message'

import { LegalEntityAccountingProfileForm } from './LegalEntitiesSettingsTab'
import {
  chartAfterSystemChange,
  keepSavedInvalidFields,
  profileSaveIndicatorStatus,
  useProfileFieldValidation,
} from './accounting-profile-field-validation'
import deCommon from '../../../../../locales/de/common.json'
import deSettings from '../../../../../locales/de/settings.json'
import enSettings from '../../../../../locales/en/settings.json'

const profileTexts = deSettings.legalEntities.profile
const accountLabel = profileTexts.purchaseExpenseAccount.label
const digits9 = profileTexts.fieldErrors.digits.replace('{{max}}', '9')

const updateMutateAsync = vi.fn()

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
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

const laborCategory = {
  key: 'labor',
  label: 'Labor',
  taxMode: 'STANDARD' as const,
  taxRate: '20.00',
  suggestedRevenueAccount: null,
}

const rule = (overrides: Partial<AccountingMappingRule> = {}): AccountingMappingRule => ({
  sourceCategoryKey: 'labor',
  sourceCategoryLabel: 'Labor',
  taxMode: 'STANDARD',
  taxRate: '20.00',
  revenueAccount: '4000',
  taxTreatment: 'automatic',
  buKey: null,
  ...overrides,
})

function values(overrides: Record<string, unknown> = {}) {
  return {
    profileCode: 'ACP-RZL-AT-EUR-1',
    mappingRules: [] as AccountingMappingRule[],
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
    vehiclePurchaseStockAccount: '',
    vehiclePurchaseSellerAccount: '',
    vehicleWorkAccount: '',
    passThroughAccount: '',
    novaAccount: '',
    badDebtLossAccount: '',
    badDebtTaxAccounts: { vat20: '', vat19: '', vat13: '', vat10: '', vat7: '', margin: '' },
    vehicleExternalCostAccount: '',
    vehicleCostOfSaleAccount: '',
    customerPaymentSource: '',
    customerPaymentAccount: '',
    customerOffsetAccount: '',
    stockAdjustmentStockAccount: '',
    stockAdjustmentAccount: '',
    purchaseCostTypeAccounts: { PARTS: '', FREIGHT: '', PACKAGING: '', RENT: '', ENERGY: '', EXTERNAL_SERVICE: '', OTHER: '' },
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
    format_version: 'RZL-FIBU-IMPORT-EURO-1',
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
    issuance_unmapped_tax_rates: [],
    mapping_readiness: { is_ready: true, missing_fields: [], unmapped_categories: [] },
  } as unknown as AccountingProfileRecord
  updateMutateAsync.mockReset()
  vi.mocked(toast.error).mockReset()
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
    type(profileTexts.fields.chart, 'EA')
    await passDebounce()

    expect(updateMutateAsync).toHaveBeenCalledTimes(1)
    expect(updateMutateAsync.mock.calls[0][0]).toMatchObject({
      chart: 'EA',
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
    const { result } = renderHook(() => useProfileFieldValidation(values(), 'AT'))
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
    const { result } = renderHook(() => useProfileFieldValidation(values(), 'AT'))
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

  it.each([
    ['EKR', 'UGB, EA'],
    ['SKR03', 'UGB, EA'],
  ])('explains the chart %s at the field and sends nothing', async (chart, options) => {
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(profileTexts.fields.chart, chart)
    await passDebounce()

    const input = screen.getByLabelText(profileTexts.fields.chart)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(profileTexts.fieldErrors.chart.replace('{{options}}', options))
    expect(updateMutateAsync).not.toHaveBeenCalled()
  })

  it.each(['abc', '1234567890'])('explains the revenue account %s at its row and saves the other fields', async (value) => {
    profileFixture = { ...profileFixture, required_source_categories: [laborCategory], mapping_rules: [rule()] }
    render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(profileTexts.mappings.revenueAccount, value)
    type(profileTexts.fields.chart, 'EA')
    await passDebounce()

    const input = screen.getByLabelText(profileTexts.mappings.revenueAccount)
    expect(input).toHaveAttribute('aria-invalid', 'true')
    expect(input).toHaveAccessibleDescription(digits9)
    expect(updateMutateAsync.mock.calls[0][0]).toMatchObject({
      chart: 'EA',
      mappingRules: [{ revenueAccount: '4000' }],
    })
  })

  it.each([
    ['a non-digit account', { revenueAccount: 'abc' }],
    ['a ten digit account', { revenueAccount: '1234567890' }],
    ['a manual row without BU key', { taxTreatment: 'manual_bu' as const, buKey: '' }],
  ])('sends %s as saved, or not at all when never saved', (_name, overrides) => {
    const bad = values({ mappingRules: [rule(overrides)] })

    expect(keepSavedInvalidFields(bad, values({ mappingRules: [rule()] })).mappingRules).toEqual([rule()])
    expect(keepSavedInvalidFields(bad, values()).mappingRules).toEqual([])
  })

  it.each([
    ['ACP-DATEV-DE-EUR-1', 'UGB', 'SKR03'],
    ['ACP-RZL-AT-EUR-1', 'EKR', 'UGB'],
    ['ACP-BMD-AT-EUR-1', 'SKR04', 'UGB'],
  ])('never sends a chart %s refuses (%s)', (profileCode, chart, fallback) => {
    // The chart is stored under another system, so the API would check it.
    const sent = keepSavedInvalidFields(values({ profileCode, chart }), values({ profileCode: 'OTHER', chart }))

    expect(sent.chart).toBe(fallback)
  })

  it('switching the system replaces a chart the new system refuses', () => {
    expect(chartAfterSystemChange('ACP-DATEV-DE-EUR-1', 'UGB', null)).toBe('SKR03')
    expect(chartAfterSystemChange('ACP-RZL-AT-EUR-1', 'EA', null)).toBe('EA')
    expect(chartAfterSystemChange('ACP-RZL-AT-EUR-1', '', null)).toBe('')
  })

  it('brings the stored chart back when the stored system is selected again', () => {
    const saved = { profileCode: 'ACP-DATEV-DE-EUR-1', chart: 'skr04' }

    expect(chartAfterSystemChange('ACP-DATEV-DE-EUR-1', 'UGB', saved)).toBe('skr04')
  })

  describe('a stored chart outside the list (DATEV, skr04)', () => {
    const datevEntity = { ...entity, country_iso: 'DE' } as LegalEntityRecord

    beforeEach(() => {
      profileFixture = { ...profileFixture, profile_code: 'ACP-DATEV-DE-EUR-1', chart: 'skr04' }
    })

    it('is not reported as invalid on load', async () => {
      const onSaveStatusChange = vi.fn()
      render(<LegalEntityAccountingProfileForm entity={datevEntity} onSaveStatusChange={onSaveStatusChange} />)
      await passDebounce()

      expect(screen.getByLabelText(profileTexts.fields.chart)).not.toHaveAttribute('aria-invalid', 'true')
      expect(onSaveStatusChange).not.toHaveBeenCalledWith('invalid')
    })

    it.each([
      ['left alone', null],
      ['replaced by a newly typed invalid one', 'abc'],
    ])('is sent unchanged with another field when %s', async (_name, typed) => {
      render(<LegalEntityAccountingProfileForm entity={datevEntity} />)

      if (typed) type(profileTexts.fields.chart, typed)
      type(profileTexts.fields.advisorNumber, '1001')
      await passDebounce()

      expect(updateMutateAsync).toHaveBeenCalledTimes(1)
      expect(updateMutateAsync.mock.calls[0][0]).toMatchObject({ advisorNumber: '1001', chart: 'skr04' })
    })
  })

  it('shows no error for a field the selected system hides', () => {
    const hidden = values({ profileCode: 'ACP-BMD-AT-EUR-1', rzlSteuercodeVat20: 'xx' })
    const { result } = renderHook(() => useProfileFieldValidation(hidden, 'AT'))

    expect(result.current.fieldErrors).toEqual({})
  })

  it('reports the profile as invalid while a shown value is not stored', async () => {
    const onSaveStatusChange = vi.fn()
    render(<LegalEntityAccountingProfileForm entity={entity} onSaveStatusChange={onSaveStatusChange} />)

    type(accountLabel, '12a')
    await passDebounce()

    expect(onSaveStatusChange).toHaveBeenLastCalledWith('invalid')
  })

  it.each([0, 1000])('warns when the form is left with an invalid account after %i ms', async (wait) => {
    const { unmount } = render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(accountLabel, '12a')
    await act(() => vi.advanceTimersByTimeAsync(wait))
    const tabClose = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(tabClose)
    unmount()

    expect(tabClose.defaultPrevented).toBe(true)
    expect(toast.error).toHaveBeenCalledWith(deCommon.documentSave.leaveInvalid, expect.anything())
  })

  it('leaves silently once the value is valid again', async () => {
    const { unmount } = render(<LegalEntityAccountingProfileForm entity={entity} />)

    type(accountLabel, '12a')
    type(accountLabel, '1200')
    await passDebounce()
    unmount()

    expect(toast.error).not.toHaveBeenCalled()
  })

  it('has every field error text in EN', () => {
    for (const key of Object.keys(profileTexts.fieldErrors) as Array<keyof typeof profileTexts.fieldErrors>) {
      expect(enSettings.legalEntities.profile.fieldErrors[key]).toBeTruthy()
      expect(enSettings.legalEntities.profile.fieldErrors[key]).not.toBe(profileTexts.fieldErrors[key])
    }
  })
})
