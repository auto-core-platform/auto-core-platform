import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { ParseKeys, TFunction } from 'i18next'
import type { AccountingMappingRule } from '@/api/site-admin'
import { getApiErrorBody, getBadRequestFields } from '@/api/api-error'
import { PURCHASE_COST_TYPES, type PurchaseCostType } from '@/features/purchase-bills/cost-type'
import type { DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'
import { getErrorStatus } from '@/lib/error-utils'
import { mappingInputIds } from './accounting-mapping-anchor'
import type { DatevPurchaseTaxFormValues } from './datev-purchase-tax-settings'
import {
  BAD_DEBT_TAX_ACCOUNT_KEYS,
  BAD_DEBT_TAX_KEYS_BY_COUNTRY,
  findAccountingSystem,
  type BadDebtTaxAccountKey,
  type BadDebtTaxAccountValues,
  type CostTypeAccountValues,
} from './legal-entities/accounting-profile-state'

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
  vehiclePurchaseStockAccount: string
  vehiclePurchaseSellerAccount: string
  vehicleWorkAccount: string
  passThroughAccount: string
  novaAccount: string
  badDebtLossAccount: string
  vehicleExternalCostAccount: string
  vehicleCostOfSaleAccount: string
  customerPaymentSource: string
  customerPaymentAccount: string
  customerOffsetAccount: string
  stockAdjustmentStockAccount: string
  stockAdjustmentAccount: string
}

type ProfileValues = ProfileTextFields & {
  profileCode: string
  datevPurchaseTax: DatevPurchaseTaxFormValues
  purchaseCostTypeAccounts: CostTypeAccountValues
  badDebtTaxAccounts: BadDebtTaxAccountValues
  mappingRules: AccountingMappingRule[]
}

/** Error text per input id. */
export type ProfileFieldErrors = Partial<Record<string, string>>

type PatternRule = 'digits4' | 'digits9' | 'accountLength' | 'month'
type Rule = PatternRule | 'chart'

type FieldSpec = {
  id: string
  /** Path the API names in `field_issues`. */
  path: string
  labelKey: ParseKeys<'settings'>
  rule?: Rule
  /** Whether the form renders the input; a hidden field shows no error. Absent: always shown. */
  shown?: (form: ProfileValues, countryIso: string) => boolean
  read: (form: ProfileValues) => string
  /** `form` with this field set back to what `saved` holds. */
  restore: <T extends ProfileValues>(form: T, saved: T) => T
}

function textField(
  key: keyof ProfileTextFields,
  spec: Pick<FieldSpec, 'id' | 'path' | 'labelKey' | 'rule' | 'shown'>,
): FieldSpec {
  return {
    ...spec,
    read: (form) => form[key],
    restore: (form, saved) => ({ ...form, [key]: saved[key] }),
  }
}

function datevField(
  key: keyof DatevPurchaseTaxFormValues,
  spec: Pick<FieldSpec, 'id' | 'path' | 'labelKey' | 'rule' | 'shown'>,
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

export const costTypeAccountInputId = (type: PurchaseCostType) => `profile-cost-type-account-${type}`

function costTypeField(type: PurchaseCostType): FieldSpec {
  return {
    id: costTypeAccountInputId(type),
    path: `serializerParams.purchaseCostTypeAccounts.${type}`,
    labelKey: `legalEntities.profile.costTypeAccounts.fields.${type}`,
    rule: 'digits9',
    shown: (form, countryIso) => showsPurchaseAccount!(form, countryIso),
    read: (form) => form.purchaseCostTypeAccounts[type],
    restore: (form, saved) => ({
      ...form,
      purchaseCostTypeAccounts: { ...form.purchaseCostTypeAccounts, [type]: saved.purchaseCostTypeAccounts[type] },
    }),
  }
}

export const badDebtTaxAccountInputId = (key: BadDebtTaxAccountKey) => `profile-bad-debt-tax-account-${key}`

function badDebtTaxField(key: BadDebtTaxAccountKey): FieldSpec {
  return {
    id: badDebtTaxAccountInputId(key),
    path: `serializerParams.badDebtTaxAccounts.${key}`,
    labelKey: `legalEntities.profile.badDebt.taxLabels.${key}`,
    rule: 'digits9',
    shown: (form) => {
      const country = findAccountingSystem(form.profileCode)?.country
      return !!country && BAD_DEBT_TAX_KEYS_BY_COUNTRY[country].includes(key)
    },
    read: (form) => form.badDebtTaxAccounts[key],
    restore: (form, saved) => ({
      ...form,
      badDebtTaxAccounts: { ...form.badDebtTaxAccounts, [key]: saved.badDebtTaxAccounts[key] },
    }),
  }
}

const DATEV_PROFILE = 'ACP-DATEV-DE-EUR-1'
const RZL_PROFILE = 'ACP-RZL-AT-EUR-1'
const BMD_PROFILE = 'ACP-BMD-AT-EUR-1'

/** Mirrors `allowedChartsForProfileCode` of the API; the first entry is the default. */
const CHARTS_BY_PROFILE: Readonly<Record<string, readonly string[]>> = {
  [DATEV_PROFILE]: ['SKR03', 'SKR04'],
  [RZL_PROFILE]: ['UGB', 'EA'],
  [BMD_PROFILE]: ['UGB', 'EA'],
}

function isChartAllowed(profileCode: string, chart: string): boolean {
  const value = chart.trim()
  return value === '' || (CHARTS_BY_PROFILE[profileCode]?.includes(value) ?? true)
}

/** `chart`, or the default of `profileCode` when the API would refuse `chart` for it. */
function chartForProfile(profileCode: string, chart: string): string {
  return isChartAllowed(profileCode, chart) ? chart : (CHARTS_BY_PROFILE[profileCode]?.[0] ?? chart)
}

type StoredChart = Pick<ProfileValues, 'profileCode' | 'chart'>

/** The chart after selecting `profileCode`. Back on the stored system, the stored chart returns. */
export function chartAfterSystemChange(profileCode: string, chart: string, saved: StoredChart | null): string {
  return saved?.profileCode === profileCode ? saved.chart : chartForProfile(profileCode, chart)
}

/** Like the API: a stored chart outside the list stays valid while chart and system are unchanged. */
function isChartValid(form: StoredChart, saved: StoredChart | null): boolean {
  const unchanged = saved?.profileCode === form.profileCode && saved.chart === form.chart
  return unchanged || isChartAllowed(form.profileCode, form.chart)
}

const showsRzl: FieldSpec['shown'] = (form, countryIso) => form.profileCode === RZL_PROFILE && countryIso === 'AT'
const showsDatev: FieldSpec['shown'] = (form, countryIso) => form.profileCode === DATEV_PROFILE && countryIso === 'DE'
const showsPurchaseAccount: FieldSpec['shown'] = (form, countryIso) =>
  showsRzl(form, countryIso) || showsDatev(form, countryIso)
const showsStockAccounts: FieldSpec['shown'] = (form) => form.profileCode in CHARTS_BY_PROFILE

const FIELDS: readonly FieldSpec[] = [
  textField('advisorNumber', { id: 'profile-advisor-number', path: 'advisorNumber', labelKey: 'legalEntities.profile.fields.advisorNumber' }),
  textField('clientNumber', { id: 'profile-client-number', path: 'clientNumber', labelKey: 'legalEntities.profile.fields.clientNumber' }),
  textField('accountLength', { id: 'profile-account-length', path: 'accountLength', labelKey: 'legalEntities.profile.fields.accountLength', rule: 'accountLength' }),
  textField('defaultDebtorAccount', { id: 'profile-debtor-account', path: 'defaultDebtorAccount', labelKey: 'legalEntities.profile.fields.defaultDebtorAccount' }),
  textField('fiscalYearStartMonth', { id: 'profile-fiscal-year-start', path: 'fiscalYearStartMonth', labelKey: 'legalEntities.profile.fields.fiscalYearStartMonth', rule: 'month' }),
  {
    id: 'profile-chart',
    path: 'chart',
    labelKey: 'legalEntities.profile.fields.chart',
    rule: 'chart',
    read: (form) => form.chart,
    restore: (form, saved) => ({ ...form, chart: chartAfterSystemChange(form.profileCode, saved.chart, saved) }),
  },
  textField('rzlFirmNumber', { id: 'profile-rzl-firm-number', path: 'serializerParams.rzl.firmNumber', labelKey: 'legalEntities.profile.rzl.firmNumber', shown: showsRzl }),
  textField('rzlSteuercodeVat20', { id: 'profile-rzl-steuercode-20', path: 'serializerParams.rzl.steuercodes.vat20', labelKey: 'legalEntities.profile.rzl.steuercode20', rule: 'digits4', shown: showsRzl }),
  textField('rzlSteuercodeVat13', { id: 'profile-rzl-steuercode-13', path: 'serializerParams.rzl.steuercodes.vat13', labelKey: 'legalEntities.profile.rzl.steuercode13', rule: 'digits4', shown: showsRzl }),
  textField('rzlSteuercodeVat10', { id: 'profile-rzl-steuercode-10', path: 'serializerParams.rzl.steuercodes.vat10', labelKey: 'legalEntities.profile.rzl.steuercode10', rule: 'digits4', shown: showsRzl }),
  textField('purchaseExpenseAccount', { id: 'profile-purchase-expense-account', path: 'serializerParams.purchaseExpenseAccount', labelKey: 'legalEntities.profile.purchaseExpenseAccount.label', rule: 'digits9', shown: showsPurchaseAccount }),
  ...PURCHASE_COST_TYPES.map(costTypeField),
  textField('vehiclePurchaseStockAccount', { id: 'profile-vehicle-stock-account', path: 'serializerParams.vehiclePurchaseStockAccount', labelKey: 'legalEntities.profile.vehicleAccounts.stockLabel', rule: 'digits9', shown: showsStockAccounts }),
  textField('vehiclePurchaseSellerAccount', { id: 'profile-vehicle-seller-account', path: 'serializerParams.vehiclePurchaseSellerAccount', labelKey: 'legalEntities.profile.vehicleAccounts.sellerLabel', rule: 'digits9', shown: showsStockAccounts }),
  textField('passThroughAccount', { id: 'profile-pass-through-account', path: 'serializerParams.passThroughAccount', labelKey: 'legalEntities.profile.rounding.passThroughLabel', rule: 'digits9' }),
  textField('novaAccount', { id: 'profile-nova-account', path: 'serializerParams.novaAccount', labelKey: 'legalEntities.profile.rounding.novaLabel', rule: 'digits9' }),
  textField('badDebtLossAccount', { id: 'profile-bad-debt-loss-account', path: 'serializerParams.badDebtLossAccount', labelKey: 'legalEntities.profile.badDebt.lossLabel', rule: 'digits9' }),
  ...BAD_DEBT_TAX_ACCOUNT_KEYS.map(badDebtTaxField),
  textField('vehicleWorkAccount', { id: 'profile-vehicle-work-account', path: 'serializerParams.vehicleWorkAccount', labelKey: 'legalEntities.profile.vehicleAccounts.workLabel', rule: 'digits9', shown: showsStockAccounts }),
  textField('vehicleExternalCostAccount', { id: 'profile-vehicle-external-account', path: 'serializerParams.vehicleExternalCostAccount', labelKey: 'legalEntities.profile.vehicleAccounts.externalLabel', rule: 'digits9', shown: showsStockAccounts }),
  textField('vehicleCostOfSaleAccount', { id: 'profile-vehicle-cost-of-sale-account', path: 'serializerParams.vehicleCostOfSaleAccount', labelKey: 'legalEntities.profile.vehicleAccounts.costOfSaleLabel', rule: 'digits9', shown: showsStockAccounts }),
  textField('customerPaymentAccount', { id: 'profile-customer-payment-account', path: 'serializerParams.customerPaymentAccount', labelKey: 'legalEntities.profile.customerPayments.paymentAccountLabel', rule: 'digits9', shown: (form) => showsStockAccounts(form, '') && form.customerPaymentSource === 'ACP' }),
  textField('customerOffsetAccount', { id: 'profile-customer-offset-account', path: 'serializerParams.customerOffsetAccount', labelKey: 'legalEntities.profile.customerPayments.offsetAccountLabel', rule: 'digits9', shown: showsStockAccounts }),
  textField('stockAdjustmentStockAccount', { id: 'profile-stock-adjustment-stock-account', path: 'serializerParams.stockAdjustmentStockAccount', labelKey: 'legalEntities.profile.stockAccounts.stockLabel', rule: 'digits9', shown: showsStockAccounts }),
  textField('stockAdjustmentAccount', { id: 'profile-stock-adjustment-account', path: 'serializerParams.stockAdjustmentAccount', labelKey: 'legalEntities.profile.stockAccounts.counterLabel', rule: 'digits9', shown: showsStockAccounts }),
  datevField('intraCommunity19', { id: 'profile-datev-ig-19', path: 'serializerParams.datev.purchaseTaxKeys.intraCommunity19', labelKey: 'legalEntities.profile.datev.keys.intraCommunity19', rule: 'digits4', shown: showsDatev }),
  datevField('intraCommunity7', { id: 'profile-datev-ig-7', path: 'serializerParams.datev.purchaseTaxKeys.intraCommunity7', labelKey: 'legalEntities.profile.datev.keys.intraCommunity7', rule: 'digits4', shown: showsDatev }),
  datevField('reverseCharge19', { id: 'profile-datev-rc-19', path: 'serializerParams.datev.purchaseTaxKeys.reverseCharge19', labelKey: 'legalEntities.profile.datev.keys.reverseCharge19', rule: 'digits4', shown: showsDatev }),
  datevField('reverseCharge7', { id: 'profile-datev-rc-7', path: 'serializerParams.datev.purchaseTaxKeys.reverseCharge7', labelKey: 'legalEntities.profile.datev.keys.reverseCharge7', rule: 'digits4', shown: showsDatev }),
  datevField('thirdCountryExpenseAccount', { id: 'profile-datev-third-country-account', path: 'serializerParams.datev.thirdCountryExpenseAccount', labelKey: 'legalEntities.profile.datev.thirdCountryExpenseAccount.label', rule: 'digits9', shown: showsDatev }),
]

/** Fields without an input of their own, or repeated per row: named in messages only. */
const OTHER_LABELS: Readonly<Record<string, FieldSpec['labelKey']>> = {
  profileCode: 'legalEntities.profile.fields.system',
  'mappingRules.revenueAccount': 'legalEntities.profile.mappings.revenueAccount',
  'mappingRules.buKey': 'legalEntities.profile.mappings.buKey',
}

/** Mirrors the class-validator rules of `UpdateAccountingProfileDto`; a blank value is always allowed. */
const RULE_PATTERNS: Readonly<Record<PatternRule, RegExp>> = {
  digits4: /^\d{1,4}$/,
  digits9: /^\d{1,9}$/,
  accountLength: /^[1-8]$/,
  month: /^([1-9]|1[0-2])$/,
}

function isValid(spec: FieldSpec, form: ProfileValues, saved: StoredChart | null): boolean {
  if (spec.rule === 'chart') return isChartValid(form, saved)
  const value = spec.read(form).trim()
  return !spec.rule || value === '' || RULE_PATTERNS[spec.rule].test(value)
}

/** What `parseMappingRules` of the API refuses; it skips a row without an account. */
function mappingRuleIssues(rule: AccountingMappingRule) {
  const account = rule.revenueAccount.trim()
  return {
    revenue: account !== '' && !RULE_PATTERNS.digits9.test(account),
    buKey: account !== '' && rule.taxTreatment === 'manual_bu' && !rule.buKey?.trim(),
  }
}

function isValidRule(rule: AccountingMappingRule): boolean {
  const issues = mappingRuleIssues(rule)
  return !issues.revenue && !issues.buKey
}

/** An invalid row is sent as saved, or not at all when it was never saved. */
function keepSavedMappingRules(rules: AccountingMappingRule[], saved: AccountingMappingRule[]) {
  return rules.flatMap((rule) =>
    isValidRule(rule)
      ? [rule]
      : saved.filter(
          (stored) =>
            stored.sourceCategoryKey === rule.sourceCategoryKey &&
            stored.taxMode === rule.taxMode &&
            stored.taxRate === rule.taxRate,
        ),
  )
}

/** What may be sent: every invalid field keeps its saved value, the other fields still save. */
export function keepSavedInvalidFields<T extends ProfileValues>(form: T, saved: T): T {
  const next = FIELDS.filter((spec) => !isValid(spec, form, saved)).reduce((result, spec) => spec.restore(result, saved), form)
  return { ...next, mappingRules: keepSavedMappingRules(form.mappingRules, saved.mappingRules) }
}

function ruleMessage(rule: Rule, profileCode: string, t: TFunction<'settings'>): string {
  switch (rule) {
    case 'digits4':
      return t('legalEntities.profile.fieldErrors.digits', { max: 4 })
    case 'digits9':
      return t('legalEntities.profile.fieldErrors.digits', { max: 9 })
    case 'accountLength':
      return t('legalEntities.profile.fieldErrors.range', { min: 1, max: 8 })
    case 'month':
      return t('legalEntities.profile.fieldErrors.range', { min: 1, max: 12 })
    case 'chart':
      return t('legalEntities.profile.fieldErrors.chart', { options: CHARTS_BY_PROFILE[profileCode]?.join(', ') })
  }
}

/** Errors of the shown inputs that keep their value from being sent. */
function ruleErrorsOf(
  form: ProfileValues,
  saved: StoredChart | null,
  countryIso: string,
  t: TFunction<'settings'>,
): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {}
  for (const spec of FIELDS) {
    const shown = spec.shown?.(form, countryIso) ?? true
    if (shown && spec.rule && !isValid(spec, form, saved)) errors[spec.id] = ruleMessage(spec.rule, form.profileCode, t)
  }
  return { ...errors, ...mappingErrorsOf(form, t) }
}

function mappingErrorsOf(form: ProfileValues, t: TFunction<'settings'>): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {}
  for (const rule of form.mappingRules) {
    const ids = mappingInputIds({ key: rule.sourceCategoryKey, taxMode: rule.taxMode, taxRate: rule.taxRate })
    const issues = mappingRuleIssues(rule)
    if (issues.revenue) errors[ids.revenue] = ruleMessage('digits9', form.profileCode, t)
    if (issues.buKey) errors[ids.buKey] = t('legalEntities.profile.fieldErrors.buKey')
  }
  return errors
}

/** Values the server refused, by input id; the error stays while the field still holds that value. */
type Rejected = Readonly<Record<string, string>>

function rejectedErrorsOf(form: ProfileValues, rejected: Rejected, t: TFunction<'settings'>): ProfileFieldErrors {
  const errors: ProfileFieldErrors = {}
  for (const spec of FIELDS) {
    if (rejected[spec.id] === spec.read(form)) errors[spec.id] = t('legalEntities.profile.fieldErrors.rejected')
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

export function useProfileFieldValidation(
  form: ProfileValues | null,
  countryIso: string,
  saved: StoredChart | null = null,
) {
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

  const clearRejected = React.useCallback(() => setRejected({}), [])

  const ruleErrors = form ? ruleErrorsOf(form, saved, countryIso, t) : {}
  const fieldErrors = { ...(form ? rejectedErrorsOf(form, rejected, t) : {}), ...ruleErrors }
  const hasInvalidInput = Object.keys(ruleErrors).length > 0
  return { fieldErrors, hasInvalidInput, toFieldError, clearRejected }
}

/** The indicator must not claim "saved" while a shown value is not the stored one. */
export function profileSaveIndicatorStatus(
  status: DocumentSaveStatus,
  errors: ProfileFieldErrors,
): DocumentSaveStatus {
  if (status === 'saving' || status === 'error') return status
  return Object.keys(errors).length > 0 ? 'invalid' : status
}
