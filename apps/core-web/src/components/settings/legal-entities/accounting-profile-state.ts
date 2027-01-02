import { PURCHASE_COST_TYPES, type PurchaseCostType } from '@/features/purchase-bills/cost-type'
import { RZL_PROFILE_CODE } from '../accounting-export-target-label'
import {
  buildDatevSerializerParams,
  toDatevPurchaseTaxFormState,
  type DatevPurchaseTaxFormValues,
} from '../datev-purchase-tax-settings'
import type {
  AccountingMappingRule,
  AccountingProfileRecord,
  SourceCategoryDefinition,
  UpdateAccountingProfilePayload,
  AccountingSerializerParams,
} from '@/api/site-admin'

export const PROFILE_MAPPINGS_ANCHOR = 'profile-mappings'
const RZL_FORMAT_VERSION = 'RZL-FIBU-IMPORT-EURO-1'
export const DATEV_PROFILE_CODE = 'ACP-DATEV-DE-EUR-1'
const DATEV_FORMAT_VERSION = 'EXTF-700-Buchungsstapel-13'
const BMD_PROFILE_CODE = 'ACP-BMD-AT-EUR-1'
const BMD_FORMAT_VERSION = 'BMD-NTCS-ASCII-IMPORT-ACP-DRAFT-1'
/** AUT-3330: Steuercodes of the tax-free and not taxable cases; no suggestion, accounting decides. */
export const TAX_CASE_STEUERCODE_KEYS = ['icSupply', 'reverseCharge', 'export', 'thirdCountryService'] as const
export type TaxCaseSteuercodeKey = (typeof TAX_CASE_STEUERCODE_KEYS)[number]

function taxCaseSteuercodesOf(
  stored: Partial<Record<TaxCaseSteuercodeKey, string | null>> | undefined,
): Partial<Record<TaxCaseSteuercodeKey, string>> {
  return Object.fromEntries(TAX_CASE_STEUERCODE_KEYS.map((key) => [key, stored?.[key] ?? '']))
}

export const RZL_STEUERCODE_SUGGESTIONS = { vat20: '20', vat13: '13', vat10: '10' } as const

export type CustomerPaymentFormValues = {
  /** AUT-4531: empty until accounting chose; no default. */
  customerPaymentSource: string
  customerPaymentAccount: string
  customerOffsetAccount: string
}

export type CostTypeAccountValues = Record<PurchaseCostType, string>

/** AUT-4237: one VAT correction account per rate of AT and DE, and one for the VAT of a margin. */
export const BAD_DEBT_TAX_ACCOUNT_KEYS = ['vat20', 'vat19', 'vat13', 'vat10', 'vat7', 'margin'] as const
export type BadDebtTaxAccountKey = (typeof BAD_DEBT_TAX_ACCOUNT_KEYS)[number]
export type BadDebtTaxAccountValues = Record<BadDebtTaxAccountKey, string>

/** Margin-scheme documents are only exported to DATEV, so AT has no margin account. */
export const BAD_DEBT_TAX_KEYS_BY_COUNTRY: Readonly<Record<'AT' | 'DE', readonly BadDebtTaxAccountKey[]>> = {
  AT: ['vat20', 'vat13', 'vat10'],
  DE: ['vat19', 'vat7', 'margin'],
}

function toBadDebtTaxAccountValues(
  stored: AccountingSerializerParams['badDebtTaxAccounts'],
): BadDebtTaxAccountValues {
  return Object.fromEntries(
    BAD_DEBT_TAX_ACCOUNT_KEYS.map((key) => [key, stored?.[key] ?? '']),
  ) as BadDebtTaxAccountValues
}

function toCostTypeAccountValues(
  stored: AccountingSerializerParams['purchaseCostTypeAccounts'],
): CostTypeAccountValues {
  return Object.fromEntries(
    PURCHASE_COST_TYPES.map((type) => [type, stored?.[type] ?? '']),
  ) as CostTypeAccountValues
}

export type ProfileFormState = CustomerPaymentFormValues & {
  advisorNumber: string
  clientNumber: string
  accountLength: string
  defaultDebtorAccount: string
  fiscalYearStartMonth: string
  chart: string
  profileCode: string
  formatVersion: string
  isEnabled: boolean
  mappingRules: AccountingMappingRule[]
  rzlFirmNumber: string
  rzlCostCenterLength: string
  rzlSteuercodeVat20: string
  rzlSteuercodeVat13: string
  rzlSteuercodeVat10: string
  rzlTaxCaseSteuercodes: Partial<Record<TaxCaseSteuercodeKey, string>>
  purchaseExpenseAccount: string
  purchaseCostTypeAccounts: CostTypeAccountValues
  vehiclePurchaseStockAccount: string
  vehiclePurchaseSellerAccount: string
  vehicleWorkAccount: string
  vehicleExternalCostAccount: string
  vehicleCostOfSaleAccount: string
  stockAdjustmentStockAccount: string
  stockAdjustmentAccount: string
  datevPurchaseTax: DatevPurchaseTaxFormValues
  datevSupplyPeriod: boolean
  bookingRowsPerLine: boolean
  roundingAccount: string
  roundingSteuercode: string
  passThroughAccount: string
  novaAccount: string
  badDebtLossAccount: string
  badDebtTaxAccounts: BadDebtTaxAccountValues
  /** Stored serializer keys this form does not edit; a save replaces the whole object, so they are sent back. */
  serializerParamsRest: AccountingSerializerParams
}

const ACCOUNT_PARAM_KEYS = [
  'purchaseExpenseAccount',
  'vehiclePurchaseStockAccount',
  'vehiclePurchaseSellerAccount',
  'vehicleWorkAccount',
  'vehicleExternalCostAccount',
  'vehicleCostOfSaleAccount',
  'stockAdjustmentStockAccount',
  'stockAdjustmentAccount',
  'roundingAccount',
  'roundingSteuercode',
  'passThroughAccount',
  'novaAccount',
  'badDebtLossAccount',
  'customerPaymentSource',
  'customerPaymentAccount',
  'customerOffsetAccount',
] as const

/** Splits the account fields this form edits from the stored keys it only passes through. */
function splitAccountParams(params: AccountingSerializerParams) {
  const rest = { ...params }
  delete rest.rzl
  delete rest.datev
  delete rest.bookingRowsPerLine
  delete rest.purchaseCostTypeAccounts
  delete rest.badDebtTaxAccounts
  const accounts = {
    purchaseExpenseAccount: '',
    vehiclePurchaseStockAccount: '',
    vehiclePurchaseSellerAccount: '',
    vehicleWorkAccount: '',
    vehicleExternalCostAccount: '',
    vehicleCostOfSaleAccount: '',
    stockAdjustmentStockAccount: '',
    stockAdjustmentAccount: '',
    roundingAccount: '',
    roundingSteuercode: '',
    passThroughAccount: '',
    novaAccount: '',
    badDebtLossAccount: '',
    customerPaymentSource: '',
    customerPaymentAccount: '',
    customerOffsetAccount: '',
  }
  for (const key of ACCOUNT_PARAM_KEYS) {
    accounts[key] = params[key] ?? ''
    delete rest[key]
  }
  return { accounts, rest }
}

function isSupplyPeriodStored(params: AccountingSerializerParams): boolean {
  return params.datev?.writeSupplyPeriod === true
}

export function toProfileFormState(profile: AccountingProfileRecord): ProfileFormState {
  const { accounts, rest: serializerParamsRest } = splitAccountParams(profile.serializer_params)
  return {
    ...accounts,
    serializerParamsRest,
    badDebtTaxAccounts: toBadDebtTaxAccountValues(profile.serializer_params.badDebtTaxAccounts),
    purchaseCostTypeAccounts: toCostTypeAccountValues(profile.serializer_params.purchaseCostTypeAccounts),
    advisorNumber: profile.advisor_number ?? '',
    clientNumber: profile.client_number ?? '',
    accountLength:
      profile.account_length === null ? '' : String(profile.account_length),
    defaultDebtorAccount: profile.default_debtor_account ?? '',
    fiscalYearStartMonth:
      profile.fiscal_year_start_month === null
        ? ''
        : String(profile.fiscal_year_start_month),
    chart: profile.chart ?? '',
    profileCode: profile.profile_code ?? '',
    formatVersion: profile.format_version ?? '',
    isEnabled: profile.is_enabled,
    mappingRules: profile.mapping_rules,
    rzlFirmNumber: profile.serializer_params.rzl?.firmNumber ?? '',
    rzlCostCenterLength:
      profile.serializer_params.rzl?.costCenterLength == null
        ? ''
        : String(profile.serializer_params.rzl.costCenterLength),
    rzlSteuercodeVat20: profile.serializer_params.rzl?.steuercodes?.vat20 ?? '',
    rzlSteuercodeVat13: profile.serializer_params.rzl?.steuercodes?.vat13 ?? '',
    rzlSteuercodeVat10: profile.serializer_params.rzl?.steuercodes?.vat10 ?? '',
    rzlTaxCaseSteuercodes: taxCaseSteuercodesOf(profile.serializer_params.rzl?.steuercodes),
    datevPurchaseTax: toDatevPurchaseTaxFormState(profile.serializer_params.datev),
    datevSupplyPeriod: isSupplyPeriodStored(profile.serializer_params),
    bookingRowsPerLine: profile.serializer_params.bookingRowsPerLine === true,
  }
}

export const ACCOUNTING_SYSTEMS = [
  { key: 'datev', profileCode: DATEV_PROFILE_CODE, formatVersion: DATEV_FORMAT_VERSION, country: 'DE' },
  { key: 'rzl', profileCode: RZL_PROFILE_CODE, formatVersion: RZL_FORMAT_VERSION, country: 'AT' },
  { key: 'bmd', profileCode: BMD_PROFILE_CODE, formatVersion: BMD_FORMAT_VERSION, country: 'AT' },
] as const

export function findAccountingSystem(profileCode: string) {
  return ACCOUNTING_SYSTEMS.find((system) => system.profileCode === profileCode)
}

/** Plain-language reason why the selected profile cannot export yet. */
export function unsupportedProfileReasonKey(profileCode: string, countryIso: string | null | undefined) {
  const system = findAccountingSystem(profileCode)
  if (!system) return profileCode === '' ? 'none' : 'unknown'
  if (system.key === 'bmd') return 'bmd'
  if (system.country !== countryIso) return system.key === 'datev' ? 'countryDatev' : 'countryRzl'
  return 'unknown'
}

function blankToNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function buildSerializerParams(form: ProfileFormState, isRzl: boolean): AccountingSerializerParams {
  const base: AccountingSerializerParams = {
    ...form.serializerParamsRest,
    purchaseExpenseAccount: blankToNull(form.purchaseExpenseAccount),
    purchaseCostTypeAccounts: Object.fromEntries(
      PURCHASE_COST_TYPES.map((type) => [type, blankToNull(form.purchaseCostTypeAccounts[type])]),
    ),
    vehiclePurchaseStockAccount: blankToNull(form.vehiclePurchaseStockAccount),
    vehiclePurchaseSellerAccount: blankToNull(form.vehiclePurchaseSellerAccount),
    vehicleWorkAccount: blankToNull(form.vehicleWorkAccount),
    vehicleExternalCostAccount: blankToNull(form.vehicleExternalCostAccount),
    vehicleCostOfSaleAccount: blankToNull(form.vehicleCostOfSaleAccount),
    stockAdjustmentStockAccount: blankToNull(form.stockAdjustmentStockAccount),
    stockAdjustmentAccount: blankToNull(form.stockAdjustmentAccount),
    roundingAccount: blankToNull(form.roundingAccount),
    roundingSteuercode: blankToNull(form.roundingSteuercode),
    passThroughAccount: blankToNull(form.passThroughAccount),
    novaAccount: blankToNull(form.novaAccount),
    badDebtLossAccount: blankToNull(form.badDebtLossAccount),
    badDebtTaxAccounts: Object.fromEntries(
      BAD_DEBT_TAX_ACCOUNT_KEYS.map((key) => [key, blankToNull(form.badDebtTaxAccounts[key])]),
    ),
    customerPaymentSource: blankToNull(form.customerPaymentSource),
    customerPaymentAccount: blankToNull(form.customerPaymentAccount),
    customerOffsetAccount: blankToNull(form.customerOffsetAccount),
    bookingRowsPerLine: form.bookingRowsPerLine,
  }
  if (!isRzl) {
    return form.profileCode === DATEV_PROFILE_CODE
      ? {
          ...base,
          datev: {
            ...buildDatevSerializerParams(form.datevPurchaseTax),
            writeSupplyPeriod: form.datevSupplyPeriod,
          },
        }
      : base
  }
  const costCenterLength =
    form.rzlCostCenterLength.trim() === ''
      ? null
      : Number.parseInt(form.rzlCostCenterLength, 10)
  return {
    ...base,
    rzl: {
      firmNumber: blankToNull(form.rzlFirmNumber),
      costCenterLength,
      steuercodes: {
        vat20: blankToNull(form.rzlSteuercodeVat20),
        vat13: blankToNull(form.rzlSteuercodeVat13),
        vat10: blankToNull(form.rzlSteuercodeVat10),
        ...Object.fromEntries(
          TAX_CASE_STEUERCODE_KEYS.map((key) => [key, blankToNull(form.rzlTaxCaseSteuercodes[key] ?? '')]),
        ),
      },
    },
  }
}

export function supportsPurchaseExpenseAccount(profileCode: string, countryIso: string): boolean {
  return (
    (profileCode === DATEV_PROFILE_CODE && countryIso === 'DE') ||
    (profileCode === RZL_PROFILE_CODE && countryIso === 'AT')
  )
}

export function findMappingRule(
  rules: AccountingMappingRule[],
  category: SourceCategoryDefinition,
): AccountingMappingRule | undefined {
  return rules.find(
    (rule) =>
      rule.sourceCategoryKey === category.key &&
      rule.taxMode === category.taxMode &&
      rule.taxRate === category.taxRate,
  )
}

export function upsertMappingRule(
  rules: AccountingMappingRule[],
  category: SourceCategoryDefinition,
  updates: Partial<AccountingMappingRule>,
): AccountingMappingRule[] {
  const existing = findMappingRule(rules, category)
  const nextRule: AccountingMappingRule = {
    sourceCategoryKey: category.key,
    sourceCategoryLabel: category.label,
    taxMode: category.taxMode,
    taxRate: category.taxRate,
    revenueAccount: existing?.revenueAccount ?? category.suggestedRevenueAccount ?? '',
    taxTreatment: existing?.taxTreatment ?? 'automatic',
    buKey: existing?.buKey ?? null,
    ...updates,
  }

  const withoutCurrent = rules.filter(
    (rule) =>
      !(
        rule.sourceCategoryKey === category.key &&
        rule.taxMode === category.taxMode &&
        rule.taxRate === category.taxRate
      ),
  )

  return [...withoutCurrent, nextRule]
}

export function buildProfileUpdatePayload(
  legalEntityId: string,
  version: number,
  form: ProfileFormState,
): UpdateAccountingProfilePayload {
  const accountLength =
    form.accountLength.trim() === '' ? null : Number.parseInt(form.accountLength, 10)
  const fiscalYearStartMonth =
    form.fiscalYearStartMonth.trim() === ''
      ? null
      : Number.parseInt(form.fiscalYearStartMonth, 10)
  const isRzl = form.profileCode === RZL_PROFILE_CODE

  return {
    legalEntityId,
    expectedVersion: version,
    advisorNumber: form.advisorNumber,
    clientNumber: form.clientNumber,
    accountLength,
    defaultDebtorAccount: form.defaultDebtorAccount,
    fiscalYearStartMonth,
    chart: form.chart,
    profileCode: form.profileCode,
    formatVersion: isRzl ? RZL_FORMAT_VERSION : form.formatVersion,
    isEnabled: form.isEnabled,
    mappingRules: form.mappingRules.filter(
      (rule) => rule.revenueAccount.trim().length > 0,
    ),
    ...(findAccountingSystem(form.profileCode)
      ? { serializerParams: buildSerializerParams(form, isRzl) }
      : {}),
  }
}
