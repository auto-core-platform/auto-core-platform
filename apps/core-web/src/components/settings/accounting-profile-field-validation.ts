import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ParseKeys, TFunction } from 'i18next'
import { getApiErrorBody, getBadRequestFields } from '@/api/api-error'
import type { DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'
import { getErrorStatus } from '@/lib/error-utils'
import type { DatevPurchaseTaxFormValues } from './datev-purchase-tax-settings'

/** The text fields of the accounting profile form (AUT-2896). */
type ProfileTextFields = {
  advisorNumber: string
  clientNumber: string
  accountLength: string
  defaultDebtorAccount: string
  fiscalYearStartMonth: string
  chart: string
  rzlFirmNumber: string
  rzlSteuercodeVat20: string
  rzlSteuercodeVat13: string
  rzlSteuercodeVat10: string
  purchaseExpenseAccount: string
  stockAdjustmentStockAccount: string
  stockAdjustmentAccount: string
}

type ProfileValues = ProfileTextFields & { datevPurchaseTax: DatevPurchaseTaxFormValues }

/** Error text per input id. */
export type ProfileFieldErrors = Partial<Record<string, string>>

type Rule = 'digits4' | 'digits9' | 'accountLength' | 'month'

type FieldSpec = {
  id: string
  /** Path the API names in `field_issues`. */
  path: string
  labelKey: ParseKeys<'settings'>
  rule?: Rule
  read: (form: ProfileValues) => string
  /** `form` with this field set back to what `saved` holds. */
  restore: <T extends ProfileValues>(form: T, saved: T) => T
}

function textField(
  key: keyof ProfileTextFields,
  spec: Pick<FieldSpec, 'id' | 'path' | 'labelKey' | 'rule'>,
): FieldSpec {
  return {
    ...spec,
    read: (form) => form[key],
    restore: (form, saved) => ({ ...form, [key]: saved[key] }),
  }
}

function datevField(
  key: keyof DatevPurchaseTaxFormValues,
  spec: Pick<FieldSpec, 'id' | 'path' | 'labelKey' | 'rule'>,
): FieldSpec {
  return {
    ...spec,
    read: (form) => form.datevPurchaseTax[key],
    restore: (form, saved) => ({
      ...form,
      datevPurchaseTax: { ...form.datevPurchaseTax, [key]: saved.datevPurchaseTax[key] },
    }),
  }
}

const FIELDS: readonly FieldSpec[] = [
  textField('advisorNumber', { id: 'profile-advisor-number', path: 'advisorNumber', labelKey: 'legalEntities.profile.fields.advisorNumber' }),
  textField('clientNumber', { id: 'profile-client-number', path: 'clientNumber', labelKey: 'legalEntities.profile.fields.clientNumber' }),
  textField('accountLength', { id: 'profile-account-length', path: 'accountLength', labelKey: 'legalEntities.profile.fields.accountLength', rule: 'accountLength' }),
  textField('defaultDebtorAccount', { id: 'profile-debtor-account', path: 'defaultDebtorAccount', labelKey: 'legalEntities.profile.fields.defaultDebtorAccount' }),
  textField('fiscalYearStartMonth', { id: 'profile-fiscal-year-start', path: 'fiscalYearStartMonth', labelKey: 'legalEntities.profile.fields.fiscalYearStartMonth', rule: 'month' }),
  textField('chart', { id: 'profile-chart', path: 'chart', labelKey: 'legalEntities.profile.fields.chart' }),
  textField('rzlFirmNumber', { id: 'profile-rzl-firm-number', path: 'serializerParams.rzl.firmNumber', labelKey: 'legalEntities.profile.rzl.firmNumber' }),
  textField('rzlSteuercodeVat20', { id: 'profile-rzl-steuercode-20', path: 'serializerParams.rzl.steuercodes.vat20', labelKey: 'legalEntities.profile.rzl.steuercode20', rule: 'digits4' }),
  textField('rzlSteuercodeVat13', { id: 'profile-rzl-steuercode-13', path: 'serializerParams.rzl.steuercodes.vat13', labelKey: 'legalEntities.profile.rzl.steuercode13', rule: 'digits4' }),
  textField('rzlSteuercodeVat10', { id: 'profile-rzl-steuercode-10', path: 'serializerParams.rzl.steuercodes.vat10', labelKey: 'legalEntities.profile.rzl.steuercode10', rule: 'digits4' }),
  textField('purchaseExpenseAccount', { id: 'profile-purchase-expense-account', path: 'serializerParams.purchaseExpenseAccount', labelKey: 'legalEntities.profile.purchaseExpenseAccount.label', rule: 'digits9' }),
  textField('stockAdjustmentStockAccount', { id: 'profile-stock-adjustment-stock-account', path: 'serializerParams.stockAdjustmentStockAccount', labelKey: 'legalEntities.profile.stockAccounts.stockLabel', rule: 'digits9' }),
  textField('stockAdjustmentAccount', { id: 'profile-stock-adjustment-account', path: 'serializerParams.stockAdjustmentAccount', labelKey: 'legalEntities.profile.stockAccounts.counterLabel', rule: 'digits9' }),
  datevField('intraCommunity19', { id: 'profile-datev-ig-19', path: 'serializerParams.datev.purchaseTaxKeys.intraCommunity19', labelKey: 'legalEntities.profile.datev.keys.intraCommunity19', rule: 'digits4' }),
  datevField('intraCommunity7', { id: 'profile-datev-ig-7', path: 'serializerParams.datev.purchaseTaxKeys.intraCommunity7', labelKey: 'legalEntities.profile.datev.keys.intraCommunity7', rule: 'digits4' }),
  datevField('reverseCharge19', { id: 'profile-datev-rc-19', path: 'serializerParams.datev.purchaseTaxKeys.reverseCharge19', labelKey: 'legalEntities.profile.datev.keys.reverseCharge19', rule: 'digits4' }),
  datevField('reverseCharge7', { id: 'profile-datev-rc-7', path: 'serializerParams.datev.purchaseTaxKeys.reverseCharge7', labelKey: 'legalEntities.profile.datev.keys.reverseCharge7', rule: 'digits4' }),
  datevField('thirdCountryExpenseAccount', { id: 'profile-datev-third-country-account', path: 'serializerParams.datev.thirdCountryExpenseAccount', labelKey: 'legalEntities.profile.datev.thirdCountryExpenseAccount.label', rule: 'digits9' }),
]

/** Fields without an input of their own, or repeated per row: named in messages only. */
const OTHER_LABELS: Readonly<Record<string, FieldSpec['labelKey']>> = {
  profileCode: 'legalEntities.profile.fields.system',
  'mappingRules.revenueAccount': 'legalEntities.profile.mappings.revenueAccount',
  'mappingRules.buKey': 'legalEntities.profile.mappings.buKey',
}

/** Mirrors the class-validator rules of `UpdateAccountingProfileDto`; a blank value is always allowed. */
const RULE_PATTERNS: Readonly<Record<Rule, RegExp>> = {
  digits4: /^\d{1,4}$/,
  digits9: /^\d{1,9}$/,
  accountLength: /^[1-8]$/,
  month: /^([1-9]|1[0-2])$/,
}

function isValid(spec: FieldSpec, form: ProfileValues): boolean {
  const value = spec.read(form).trim()
  return !spec.rule || value === '' || RULE_PATTERNS[spec.rule].test(value)
}

/** What may be sent: every invalid field keeps its saved value, the other fields still save. */
export function keepSavedInvalidFields<T extends ProfileValues>(form: T, saved: T): T {
  return FIELDS.filter((spec) => !isValid(spec, form)).reduce((next, spec) => spec.restore(next, saved), form)
}

function ruleMessage(rule: Rule, t: TFunction<'settings'>): string {
  switch (rule) {
    case 'digits4':
      return t('legalEntities.profile.fieldErrors.digits', { max: 4 })
    case 'digits9':
      return t('legalEntities.profile.fieldErrors.digits', { max: 9 })
    case 'accountLength':
      return t('legalEntities.profile.fieldErrors.range', { min: 1, max: 8 })
    case 'month':
      return t('legalEntities.profile.fieldErrors.range', { min: 1, max: 12 })
  }
}

/** Values the server refused, by input id; the error stays while the field still holds that value. */
type Rejected = Readonly<Record<string, string>>

function fieldErrorsOf(form: ProfileValues, rejected: Rejected, t: TFunction<'settings'>): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {}
  for (const spec of FIELDS) {
    if (spec.rule && !isValid(spec, form)) errors[spec.id] = ruleMessage(spec.rule, t)
    else if (rejected[spec.id] === spec.read(form)) errors[spec.id] = t('legalEntities.profile.fieldErrors.rejected')
  }
  return errors
}

function fieldLabel(path: string, t: TFunction<'settings'>): string {
  const plain = path.replace(/\.\d+(?=\.|$)/g, '')
  const labelKey = FIELDS.find((spec) => spec.path === plain)?.labelKey ?? OTHER_LABELS[plain]
  return String(t(labelKey ?? 'legalEntities.profile.fieldErrors.otherField'))
}

/** The same error, naming the refused fields by their visible labels instead of the API paths. */
function withVisibleFieldNames(error: unknown, paths: string[], t: TFunction<'settings'>): Error {
  const fieldIssues = paths.map((path) => ({ field: fieldLabel(path, t), code: 'invalid' }))
  return Object.assign(new Error('Accounting profile rejected'), {
    status: getErrorStatus(error),
    data: { ...getApiErrorBody(error), field_issues: fieldIssues },
  })
}

export function useProfileFieldValidation(form: ProfileValues | null) {
  const { t } = useTranslation('settings')
  const [rejected, setRejected] = React.useState<Rejected>({})

  /** Marks the fields a failed save names and returns the error to report. */
  const toFieldError = React.useCallback(
    (error: unknown, sent: ProfileValues): unknown => {
      const paths = getBadRequestFields(error)
      if (paths.length === 0) return error
      setRejected(
        Object.fromEntries(
          FIELDS.filter((spec) => paths.includes(spec.path)).map((spec) => [spec.id, spec.read(sent)]),
        ),
      )
      return withVisibleFieldNames(error, paths, t)
    },
    [t],
  )

  const fieldErrors = form ? fieldErrorsOf(form, rejected, t) : {}
  return { fieldErrors, toFieldError }
}

/** The indicator must not claim "saved" while a shown value is not the stored one. */
export function profileSaveIndicatorStatus(
  status: DocumentSaveStatus,
  errors: ProfileFieldErrors,
): DocumentSaveStatus {
  if (status === 'saving' || status === 'error') return status
  return Object.keys(errors).length > 0 ? 'invalid' : status
}
