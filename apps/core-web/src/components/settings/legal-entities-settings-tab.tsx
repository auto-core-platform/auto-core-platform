import * as React from 'react'
import { RoundingAccountFields } from '@/components/settings/rounding-account-fields'
import { InfoHint } from '@/components/ui/info-hint'
import { RzlDraftFormatNotice } from '@/components/settings/rzl-draft-format-notice'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { LegalEntityBankAccounts } from './legal-entity-bank-accounts'
import { LegalEntityDeactivateDialog } from './legal-entity-deactivate-dialog'
import {
  buildDatevSerializerParams,
  DatevPurchaseTaxSettings,
  toDatevPurchaseTaxFormState,
  type DatevPurchaseTaxFormValues,
} from './datev-purchase-tax-settings'

import {
  type AccountingMappingRule,
  type AccountingProfileRecord,
  type LegalEntityRecord,
  type SourceCategoryDefinition,
  type UpdateAccountingProfilePayload,
  type UpdateLegalEntityPayload,
  useAccountingProfile,
  useCreateLegalEntity,
  useLegalEntities,
  useUpdateAccountingProfile,
  useUpdateLegalEntity,
  type AccountingSerializerParams,
} from '@/api/site-admin'
import { DocumentSaveIndicator } from '@/components/document-save/DocumentSaveIndicator'
import { DocumentBrandingSettings } from '@/components/settings/document-branding/DocumentBrandingSettings'
import { StatusBadge } from '@/components/status/StatusBadge'
import { ReadinessBadge, ReadyMark } from './readiness-badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useDebouncedAutoSave, type DocumentSaveStatus } from '@/hooks/useDebouncedAutoSave'
import { guardedNavigation } from '@/lib/navigation-guard'
import { PurchaseLeaveDialog } from '@/pages/vehicle-stock/use-purchase-leave-guard'
import { useAutoSaveLeaveGuard } from './useAutoSaveLeaveGuard'
import { useIsMobile } from '@/hooks/use-mobile'
import { i18n } from '@/lib/i18n'
import {
  adoptServerState,
  changedFields,
  createSaveQueue,
  saveSellerSnapshot,
} from './legal-entity-seller-save'
import { getSourceCategoryLabel } from './source-category-label'
import {
  validateSellerFields,
  type SellerFieldErrors,
  type SellerValidatedField,
} from '@/lib/legal-entity-seller-validation'
import { formatPercent } from '@/lib/format'
import { cn } from '@/lib/utils'
import {
  applySuggestedRevenueAccounts,
  countApplicableSuggestions,
  findCategoriesWithoutAccount,
  isSameCategory,
  mergeOptionalCategories,
} from './accounting-mapping-suggestions'
import { SettingsTabLoadingState } from '@/components/settings/settings-tab-shared'
import { ShopSuppliesCard } from './ShopSuppliesCard'
import { LegalEntityAccountingSummary } from './LegalEntityAccountingSummary'
import { LegalEntitySectionNav } from './LegalEntitySectionNav'
import type { LegalEntitySection } from './legal-entity-sections'
import { useSelectedLegalEntity } from './useSelectedLegalEntity'
import {
  chartAfterSystemChange,
  keepSavedInvalidFields,
  mappingInputIds,
  profileSaveIndicatorStatus,
  useProfileFieldValidation,
  type ProfileFieldErrors,
} from './accounting-profile-field-validation'
import { ProfileInput } from './accounting-profile-input'
import { Textarea } from '@/components/ui/textarea'

type SellerFormState = {
  name: string
  addressStreet: string
  addressLine2: string
  addressZip: string
  addressCity: string
  taxNumber: string
  vatId: string
  iban: string
  bic: string
  bankName: string
  email: string
  phone: string
  registrationNumber: string
  registrationCourt: string
  representatives: string
  paymentTermsDays: string
  paymentTermsText: string
  rksvMode: LegalEntityRecord['rksv_mode']
}

function toFormState(entity: LegalEntityRecord): SellerFormState {
  return {
    name: entity.name,
    addressStreet: entity.address_street ?? '',
    addressLine2: entity.address_line2 ?? '',
    addressZip: entity.address_zip ?? '',
    addressCity: entity.address_city ?? '',
    taxNumber: entity.tax_number ?? '',
    vatId: entity.vat_id ?? '',
    iban: entity.iban ?? '',
    bic: entity.bic ?? '',
    bankName: entity.bank_name ?? '',
    email: entity.email ?? '',
    phone: entity.phone ?? '',
    registrationNumber: entity.registration_number ?? '',
    registrationCourt: entity.registration_court ?? '',
    representatives: entity.representatives ?? '',
    paymentTermsDays:
      entity.payment_terms_days === null ? '' : String(entity.payment_terms_days),
    paymentTermsText: entity.payment_terms_text ?? '',
    rksvMode: entity.rksv_mode ?? 'OFF',
  }
}

/** The server compacts UID/IBAN/BIC. */
const SERVER_NORMALIZED_FIELDS = ['vatId', 'iban', 'bic'] as const

function normalizeOptionalFormString(value: string): string | null {
  const trimmed = value.trim()
  return trimmed.length === 0 ? null : trimmed
}

function getPaymentTermsDaysError(
  value: string,
  t: TFunction<'settings'>,
): string | null {
  const trimmed = value.trim()
  if (trimmed === '') {
    return t('legalEntities.seller.errors.paymentTermsDaysRequired')
  }
  if (!/^\d+$/.test(trimmed)) {
    return t('legalEntities.seller.errors.paymentTermsDaysRange')
  }
  const parsed = Number.parseInt(trimmed, 10)
  if (parsed < 0 || parsed > 365) {
    return t('legalEntities.seller.errors.paymentTermsDaysRange')
  }
  return null
}

/** A queued save must not send an emptied name or unusable payment terms; the other fields still save. */
function keepSavedRequiredFields(
  form: SellerFormState,
  saved: SellerFormState,
  t: TFunction<'settings'>,
): SellerFormState {
  return {
    ...form,
    name: form.name.trim() ? form.name : saved.name,
    paymentTermsDays:
      getPaymentTermsDaysError(form.paymentTermsDays, t) === null ? form.paymentTermsDays : saved.paymentTermsDays,
  }
}

type SellerRequiredField = 'name' | 'paymentTermsDays'

function getSellerRequiredErrors(
  form: SellerFormState,
  t: TFunction<'settings'>,
): Partial<Record<SellerRequiredField, string>> {
  const errors: Partial<Record<SellerRequiredField, string>> = {}
  if (form.name.trim() === '') errors.name = t('legalEntities.seller.errors.nameRequired')
  const paymentTermsDays = getPaymentTermsDaysError(form.paymentTermsDays, t)
  if (paymentTermsDays) errors.paymentTermsDays = paymentTermsDays
  return errors
}

function SellerNameField({
  value,
  error,
  onChange,
}: {
  value: string
  error: string | undefined
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-2 md:col-span-2">
      <Label htmlFor="seller-name" className={REQUIRED_LABEL_CLASS}>{t('legalEntities.seller.fields.legalName')}</Label>
      <Input
        id="seller-name"
        aria-required
        className="max-sm:min-h-11"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'seller-name-error' : undefined}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <p id="seller-name-error" role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

function buildUpdatePayload(
  entityId: string,
  form: SellerFormState,
): UpdateLegalEntityPayload {
  const paymentTermsDays = Number.parseInt(form.paymentTermsDays.trim(), 10)

  return {
    id: entityId,
    name: form.name.trim(),
    addressStreet: normalizeOptionalFormString(form.addressStreet),
    addressLine2: normalizeOptionalFormString(form.addressLine2),
    addressZip: normalizeOptionalFormString(form.addressZip),
    addressCity: normalizeOptionalFormString(form.addressCity),
    taxNumber: normalizeOptionalFormString(form.taxNumber),
    vatId: normalizeOptionalFormString(form.vatId),
    iban: normalizeOptionalFormString(form.iban),
    bic: normalizeOptionalFormString(form.bic),
    bankName: normalizeOptionalFormString(form.bankName),
    email: normalizeOptionalFormString(form.email),
    phone: normalizeOptionalFormString(form.phone),
    registrationNumber: normalizeOptionalFormString(form.registrationNumber),
    registrationCourt: normalizeOptionalFormString(form.registrationCourt),
    representatives: normalizeOptionalFormString(form.representatives),
    paymentTermsDays,
    paymentTermsText: normalizeOptionalFormString(form.paymentTermsText),
    rksvMode: form.rksvMode,
  }
}

function SellerFieldError({ field, errors }: { field: SellerValidatedField; errors: SellerFieldErrors }) {
  const code = errors[field]
  if (!code) return null
  return (
    <p id={`seller-${field}-error`} role="alert" className="text-xs text-destructive">
      {i18n.t(`errors:codes.${code}`)}
    </p>
  )
}

function sellerFieldA11y(field: SellerValidatedField, errors: SellerFieldErrors) {
  return {
    'aria-invalid': Boolean(errors[field]),
    'aria-describedby': errors[field] ? `seller-${field}-error` : undefined,
    className: 'max-sm:min-h-11',
  }
}

function formatMissingField(field: string, countryIso: 'AT' | 'DE', t: TFunction<'settings'>) {
  switch (field) {
    case 'tax_number_or_vat_id':
      return t('legalEntities.seller.missing.taxNumberOrVatId')
    case 'vat_id':
      return countryIso === 'AT'
        ? t('legalEntities.seller.missing.vatIdAt')
        : t('legalEntities.seller.missing.vatIdDe')
    case 'payment_terms_days':
      return t('legalEntities.seller.missing.paymentTermsDays')
    case 'payment_terms_text':
      return t('legalEntities.seller.missing.paymentTermsText')
    case 'address_street':
      return t('legalEntities.seller.missing.addressStreet')
    case 'address_zip':
      return t('legalEntities.seller.missing.addressZip')
    case 'address_city':
      return t('legalEntities.seller.missing.addressCity')
    default:
      return field.replaceAll('_', ' ')
  }
}

const RZL_PROFILE_CODE = 'ACP-RZL-AT-EUR-1'
const PROFILE_MAPPINGS_ANCHOR = 'profile-mappings'
const RZL_FORMAT_VERSION = 'RZL-FIBU-IMPORT-ACP-DRAFT-1'
const DATEV_PROFILE_CODE = 'ACP-DATEV-DE-EUR-1'
const DATEV_FORMAT_VERSION = 'EXTF-700-Buchungsstapel-13'
const BMD_PROFILE_CODE = 'ACP-BMD-AT-EUR-1'
const BMD_FORMAT_VERSION = 'BMD-NTCS-ASCII-IMPORT-ACP-DRAFT-1'
const RZL_STEUERCODE_SUGGESTIONS = { vat20: '20', vat13: '13', vat10: '10' } as const

type ProfileFormState = {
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
  purchaseExpenseAccount: string
  stockAdjustmentStockAccount: string
  stockAdjustmentAccount: string
  datevPurchaseTax: DatevPurchaseTaxFormValues
  roundingAccount: string
  roundingSteuercode: string
  /** Stored serializer keys this form does not edit; a save replaces the whole object, so they are sent back. */
  serializerParamsRest: AccountingSerializerParams
}

const ACCOUNT_PARAM_KEYS = [
  'purchaseExpenseAccount',
  'stockAdjustmentStockAccount',
  'stockAdjustmentAccount',
  'roundingAccount',
  'roundingSteuercode',
] as const

/** Splits the account fields this form edits from the stored keys it only passes through. */
function splitAccountParams(params: AccountingSerializerParams) {
  const rest = { ...params }
  delete rest.rzl
  delete rest.datev
  const accounts = {
    purchaseExpenseAccount: '',
    stockAdjustmentStockAccount: '',
    stockAdjustmentAccount: '',
    roundingAccount: '',
    roundingSteuercode: '',
  }
  for (const key of ACCOUNT_PARAM_KEYS) {
    accounts[key] = params[key] ?? ''
    delete rest[key]
  }
  return { accounts, rest }
}

function toProfileFormState(profile: AccountingProfileRecord): ProfileFormState {
  const { accounts, rest: serializerParamsRest } = splitAccountParams(profile.serializer_params)
  return {
    ...accounts,
    serializerParamsRest,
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
    datevPurchaseTax: toDatevPurchaseTaxFormState(profile.serializer_params.datev),
  }
}

const ACCOUNTING_SYSTEMS = [
  { key: 'datev', profileCode: DATEV_PROFILE_CODE, formatVersion: DATEV_FORMAT_VERSION, country: 'DE' },
  { key: 'rzl', profileCode: RZL_PROFILE_CODE, formatVersion: RZL_FORMAT_VERSION, country: 'AT' },
  { key: 'bmd', profileCode: BMD_PROFILE_CODE, formatVersion: BMD_FORMAT_VERSION, country: 'AT' },
] as const

function findAccountingSystem(profileCode: string) {
  return ACCOUNTING_SYSTEMS.find((system) => system.profileCode === profileCode)
}

/** Plain-language reason why the selected profile cannot export yet. */
function unsupportedProfileReasonKey(profileCode: string, countryIso: string | null | undefined) {
  const system = findAccountingSystem(profileCode)
  if (!system) return profileCode === '' ? 'none' : 'unknown'
  if (system.key === 'bmd') return 'bmd'
  if (system.country !== countryIso) return system.key === 'datev' ? 'countryDatev' : 'countryRzl'
  return 'unknown'
}

function AccountingSystemFields({
  profileCode,
  onSelect,
}: {
  profileCode: string
  onSelect: (profileCode: string) => void
}) {
  const { t } = useTranslation('settings')
  const known = findAccountingSystem(profileCode)
  return (
    <div className="grid gap-2 md:col-span-2">
      <Label htmlFor="profile-system">{t('legalEntities.profile.fields.system')}</Label>
      <Select value={profileCode === '' ? undefined : profileCode} onValueChange={onSelect}>
        <SelectTrigger id="profile-system" className="min-h-11">
          <SelectValue placeholder={t('legalEntities.profile.system.placeholder')} />
        </SelectTrigger>
        <SelectContent>
          {ACCOUNTING_SYSTEMS.map((system) => (
            <SelectItem key={system.key} value={system.profileCode}>
              {t(`legalEntities.profile.system.options.${system.key}`)}
            </SelectItem>
          ))}
          {profileCode !== '' && !known ? (
            <SelectItem value={profileCode} disabled>
              {t('legalEntities.profile.system.other')}
            </SelectItem>
          ) : null}
        </SelectContent>
      </Select>
    </div>
  )
}

function blankToNull(value: string): string | null {
  const trimmed = value.trim()
  return trimmed === '' ? null : trimmed
}

function buildSerializerParams(form: ProfileFormState, isRzl: boolean): AccountingSerializerParams {
  const base: AccountingSerializerParams = {
    ...form.serializerParamsRest,
    purchaseExpenseAccount: blankToNull(form.purchaseExpenseAccount),
    stockAdjustmentStockAccount: blankToNull(form.stockAdjustmentStockAccount),
    stockAdjustmentAccount: blankToNull(form.stockAdjustmentAccount),
    roundingAccount: blankToNull(form.roundingAccount),
    roundingSteuercode: blankToNull(form.roundingSteuercode),
  }
  if (!isRzl) {
    return form.profileCode === DATEV_PROFILE_CODE
      ? { ...base, datev: buildDatevSerializerParams(form.datevPurchaseTax) }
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
      },
    },
  }
}

function supportsPurchaseExpenseAccount(profileCode: string, countryIso: string): boolean {
  return (
    (profileCode === DATEV_PROFILE_CODE && countryIso === 'DE') ||
    (profileCode === RZL_PROFILE_CODE && countryIso === 'AT')
  )
}

function PurchaseExpenseAccountField({
  value,
  errors: fieldErrors,
  onChange,
}: {
  value: string
  errors: ProfileFieldErrors
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid max-w-sm gap-2">
      <div className="flex items-center gap-1.5">
        <Label htmlFor="profile-purchase-expense-account">
          {t('legalEntities.profile.purchaseExpenseAccount.label')}
        </Label>
        <InfoHint label={t('legalEntities.profile.purchaseExpenseAccount.infoAria')}>
          {t('legalEntities.profile.purchaseExpenseAccount.info')}
        </InfoHint>
      </div>
      <ProfileInput
        errors={fieldErrors}
        id="profile-purchase-expense-account"
        inputMode="numeric"
        pattern="[0-9]{1,9}"
        maxLength={9}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  )
}

function StockAdjustmentAccountFields({
  profileCode,
  stockAccount,
  counterAccount,
  errors: fieldErrors,
  onChange,
}: {
  profileCode: string
  stockAccount: string
  counterAccount: string
  errors: ProfileFieldErrors
  onChange: (patch: { stockAdjustmentStockAccount?: string; stockAdjustmentAccount?: string }) => void
}) {
  const { t } = useTranslation('settings')
  if (!findAccountingSystem(profileCode)) return null
  return (
    <div className="grid max-w-sm gap-3">
      <div className="flex items-center gap-1.5">
        <h3 className="font-medium">{t('legalEntities.profile.stockAccounts.title')}</h3>
        <InfoHint label={t('legalEntities.profile.stockAccounts.infoAria')}>
          {t('legalEntities.profile.stockAccounts.info')}
        </InfoHint>
      </div>
      <div className="grid gap-2">
        <Label htmlFor="profile-stock-adjustment-stock-account">
          {t('legalEntities.profile.stockAccounts.stockLabel')}
        </Label>
        <ProfileInput
          errors={fieldErrors}
          id="profile-stock-adjustment-stock-account"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          value={stockAccount}
          onChange={(event) => onChange({ stockAdjustmentStockAccount: event.target.value })}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="profile-stock-adjustment-account">
          {t('legalEntities.profile.stockAccounts.counterLabel')}
        </Label>
        <ProfileInput
          errors={fieldErrors}
          id="profile-stock-adjustment-account"
          inputMode="numeric"
          pattern="[0-9]{1,9}"
          maxLength={9}
          value={counterAccount}
          onChange={(event) => onChange({ stockAdjustmentAccount: event.target.value })}
        />
      </div>
    </div>
  )
}

function findMappingRule(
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

function upsertMappingRule(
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

function buildProfileUpdatePayload(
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

function formatRzlExportMissingField(field: string, t: TFunction<'settings'>) {
  switch (field) {
    case 'firm_number':
      return t('legalEntities.profile.exportMissing.firmNumber')
    case 'steuercode_vat20':
      return t('legalEntities.profile.exportMissing.steuercodeVat20')
    case 'steuercode_vat13':
      return t('legalEntities.profile.exportMissing.steuercodeVat13')
    case 'steuercode_vat10':
      return t('legalEntities.profile.exportMissing.steuercodeVat10')
    case 'format_version':
      return t('legalEntities.profile.exportMissing.formatVersion')
    case 'chart':
      return t('legalEntities.profile.exportMissing.chart')
    case 'account_length':
      return t('legalEntities.profile.exportMissing.accountLength')
    case 'default_debtor_account':
      return t('legalEntities.profile.exportMissing.defaultDebtorAccount')
    default:
      return field.replaceAll('_', ' ')
  }
}

function formatProfileMissingField(field: string, t: TFunction<'settings'>) {
  switch (field) {
    case 'advisor_number':
      return t('legalEntities.profile.missing.advisorNumber')
    case 'client_number':
      return t('legalEntities.profile.missing.clientNumber')
    case 'account_length':
      return t('legalEntities.profile.missing.accountLength')
    case 'default_debtor_account':
      return t('legalEntities.profile.missing.defaultDebtorAccount')
    case 'mapping_rules':
      return t('legalEntities.profile.missing.mappingRules')
    default:
      return field.replaceAll('_', ' ')
  }
}

function ProfileReadinessBox({
  readiness,
  unmappedCategories,
}: {
  readiness: { is_ready: boolean; missing_fields: string[] }
  unmappedCategories: readonly SourceCategoryDefinition[]
}) {
  const { t } = useTranslation('settings')
  if (readiness.is_ready) return null
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <ReadinessBadge
          isReady={false}
          incompleteLabel={t('legalEntities.table.incompleteBadge', { count: readiness.missing_fields.length })}
          missingList={readiness.missing_fields.map((field) => formatProfileMissingField(field, t)).join(', ')}
        />
      </div>
      <p className="mt-2 break-words text-sm text-muted-foreground">
        {t('legalEntities.missingPrefix', {
          fields: formatProfileMissingFields(readiness.missing_fields, unmappedCategories, t),
        })}{' '}
        {unmappedCategories.length > 0 ? (
          <a className="inline-flex min-h-11 items-center text-primary underline" href={`#${PROFILE_MAPPINGS_ANCHOR}`}>
            {t('legalEntities.profile.mappings.open')}
          </a>
        ) : null}
      </p>
    </>
  )
}

function SellerReadinessBox({
  readiness,
  countryIso,
}: {
  readiness: { is_ready: boolean; missing_fields: string[] }
  countryIso: 'AT' | 'DE'
}) {
  const { t } = useTranslation('settings')
  const row = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1'
  if (readiness.is_ready) {
    return (
      <div className={row}>
        <ReadyMark label={t('legalEntities.seller.ready')} />
      </div>
    )
  }
  const missing = readiness.missing_fields.map((field) => formatMissingField(field, countryIso, t)).join(', ')
  return (
    <>
      <div className={row}>
        <ReadinessBadge
          isReady={false}
          incompleteLabel={t('legalEntities.table.incompleteBadge', { count: readiness.missing_fields.length })}
          missingList={missing}
        />
      </div>
      <p className="mt-2 break-words text-sm text-muted-foreground">{t('legalEntities.missingPrefix', { fields: missing })}</p>
    </>
  )
}

function formatProfileMissingFields(
  fields: readonly string[],
  unmappedCategories: readonly SourceCategoryDefinition[],
  t: TFunction<'settings'>,
) {
  return fields
    .map((field) =>
      field === 'mapping_rules' && unmappedCategories.length > 0
        ? t('legalEntities.profile.mappings.missingNamed', { count: unmappedCategories.length })
        : formatProfileMissingField(field, t),
    )
    .join(', ')
}

export function LegalEntityAccountingProfileForm({
  entity,
  onSaveStatusChange,
}: {
  entity: LegalEntityRecord
  onSaveStatusChange?: (status: DocumentSaveStatus) => void
}) {
  const { t } = useTranslation('settings')
  const { data: profile, isLoading } = useAccountingProfile(entity.id)
  const updateMutation = useUpdateAccountingProfile()
  const [form, setForm] = React.useState<ProfileFormState | null>(null)
  const [version, setVersion] = React.useState(1)
  const lastSavedRef = React.useRef('')
  // The stored form for rendering; `lastSavedRef` serves the save callback.
  const [savedForm, setSavedForm] = React.useState<ProfileFormState | null>(null)
  const updateMutationRef = React.useRef(updateMutation)
  const versionRef = React.useRef(1)
  const previousEntityIdRef = React.useRef(entity.id)
  const { fieldErrors, hasInvalidInput, toFieldError, clearRejected } = useProfileFieldValidation(
    form,
    entity.country_iso,
    savedForm,
  )

  React.useEffect(() => {
    updateMutationRef.current = updateMutation
  })

  React.useEffect(() => {
    if (!profile) {
      return
    }

    if (previousEntityIdRef.current !== entity.id) {
      const nextForm = toProfileFormState(profile)
      setForm(nextForm)
      setVersion(profile.version)
      versionRef.current = profile.version
      lastSavedRef.current = JSON.stringify(nextForm)
      setSavedForm(nextForm)
      previousEntityIdRef.current = entity.id
      return
    }

    if (!form) {
      const nextForm = toProfileFormState(profile)
      setForm(nextForm)
      setVersion(profile.version)
      versionRef.current = profile.version
      lastSavedRef.current = JSON.stringify(nextForm)
      setSavedForm(nextForm)
    }
  }, [entity.id, form, profile])

  const saveProfile = React.useCallback(
    async (snapshot: ProfileFormState, signal: AbortSignal) => {
      const sendable = keepSavedInvalidFields(snapshot, JSON.parse(lastSavedRef.current) as ProfileFormState)
      const serialized = JSON.stringify(sendable)
      if (serialized === lastSavedRef.current) {
        return
      }

      const updated = await updateMutationRef.current
        .mutateAsync(buildProfileUpdatePayload(entity.id, versionRef.current, sendable))
        .catch((error: unknown) => {
          throw toFieldError(error, sendable)
        })
      if (signal.aborted) {
        return
      }

      clearRejected()
      lastSavedRef.current = serialized
      setSavedForm(sendable)
      versionRef.current = updated.version
      setVersion(updated.version)
    },
    [clearRejected, entity.id, toFieldError],
  )

  const { saveStatus, triggerAutoSave, setUnsaveableInput } = useDebouncedAutoSave({
    save: saveProfile,
    shouldSave: () => true,
  })

  // After every change: the change itself resets the mark.
  React.useEffect(() => {
    setUnsaveableInput(hasInvalidInput)
  }, [form, hasInvalidInput, setUnsaveableInput])

  const shownStatus = profileSaveIndicatorStatus(saveStatus, fieldErrors)
  React.useEffect(() => {
    onSaveStatusChange?.(shownStatus)
  }, [onSaveStatusChange, shownStatus])

  const updateForm = (updater: (current: ProfileFormState) => ProfileFormState) => {
    setForm((current) => {
      if (!current) {
        return current
      }
      const next = updater(current)
      triggerAutoSave(next)
      return next
    })
  }

  const updateMappingField = (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => {
    updateForm((current) => ({
      ...current,
      mappingRules: upsertMappingRule(current.mappingRules, category, updates),
    }))
  }

  if (isLoading || !profile || !form) {
    return (
      <SettingsTabLoadingState className="min-h-[160px] rounded-lg border bg-card p-6 shadow-sm" />
    )
  }

  const readiness = profile.mapping_readiness
  const unmappedCategories = findCategoriesWithoutAccount(
    profile.required_source_categories,
    form.mappingRules,
  )
  const applicableSuggestions = countApplicableSuggestions(
    profile.required_source_categories,
    form.mappingRules,
  )

  return (
    <div className="space-y-6 rounded-lg border bg-card p-6 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-medium">{t('legalEntities.profile.title')}</h2>
        </div>
        <DocumentSaveIndicator status={shownStatus} />
      </div>

      <div className="rounded-md border border-border bg-muted/50 p-4">
        <ProfileReadinessBox
          readiness={readiness}
          unmappedCategories={unmappedCategories}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="grid gap-2">
          <Label htmlFor="profile-advisor-number">{t('legalEntities.profile.fields.advisorNumber')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={32}
            id="profile-advisor-number"
            value={form.advisorNumber}
            onChange={(event) =>
              updateForm((current) => ({ ...current, advisorNumber: event.target.value }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-client-number">{t('legalEntities.profile.fields.clientNumber')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={32}
            id="profile-client-number"
            value={form.clientNumber}
            onChange={(event) =>
              updateForm((current) => ({ ...current, clientNumber: event.target.value }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-account-length">{t('legalEntities.profile.fields.accountLength')}</Label>
          <ProfileInput
            errors={fieldErrors}
            id="profile-account-length"
            type="number"
            min={1}
            max={8}
            value={form.accountLength}
            onChange={(event) =>
              updateForm((current) => ({ ...current, accountLength: event.target.value }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-debtor-account">{t('legalEntities.profile.fields.defaultDebtorAccount')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={16}
            id="profile-debtor-account"
            value={form.defaultDebtorAccount}
            onChange={(event) =>
              updateForm((current) => ({
                ...current,
                defaultDebtorAccount: event.target.value,
              }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-fiscal-year-start">{t('legalEntities.profile.fields.fiscalYearStartMonth')}</Label>
          <ProfileInput
            errors={fieldErrors}
            id="profile-fiscal-year-start"
            type="number"
            min={1}
            max={12}
            value={form.fiscalYearStartMonth}
            onChange={(event) =>
              updateForm((current) => ({
                ...current,
                fiscalYearStartMonth: event.target.value,
              }))
            }
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="profile-chart">{t('legalEntities.profile.fields.chart')}</Label>
          <ProfileInput
            errors={fieldErrors}
            maxLength={32}
            id="profile-chart"
            value={form.chart}
            onChange={(event) =>
              updateForm((current) => ({ ...current, chart: event.target.value }))
            }
          />
        </div>
        <AccountingSystemFields
          profileCode={form.profileCode}
          onSelect={(profileCode) =>
            updateForm((current) => ({
              ...current,
              profileCode,
              chart: chartAfterSystemChange(profileCode, current.chart, savedForm),
              formatVersion: findAccountingSystem(profileCode)?.formatVersion ?? current.formatVersion,
              isEnabled: current.profileCode === profileCode ? current.isEnabled : false,
            }))
          }
        />
      </div>

      {form.profileCode === DATEV_PROFILE_CODE && entity.country_iso === 'DE' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between rounded-md border border-border p-4">
            <div>
              <p className="text-sm font-medium text-foreground">{t('legalEntities.profile.datev.title')}</p>
            </div>
            <Checkbox
              checked={form.isEnabled}
              onCheckedChange={(checked) =>
                updateForm((current) => ({ ...current, isEnabled: checked === true }))
              }
            />
          </div>
          <DatevPurchaseTaxSettings
            legalEntityId={entity.id}
            purchaseExpenseAccount={form.purchaseExpenseAccount}
            values={form.datevPurchaseTax}
            errors={fieldErrors}
            onChange={(patch) =>
              updateForm((current) => ({
                ...current,
                datevPurchaseTax: { ...current.datevPurchaseTax, ...patch },
              }))
            }
          />
        </div>
      ) : form.profileCode === RZL_PROFILE_CODE && entity.country_iso === 'AT' ? (
        <div className="space-y-4">
          <div className="space-y-3 rounded-md border border-border p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{t('legalEntities.profile.rzl.title')}</p>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-auto min-h-11 w-full whitespace-normal sm:w-auto"
                onClick={() =>
                  updateForm((current) => ({
                    ...current,
                    rzlSteuercodeVat20: RZL_STEUERCODE_SUGGESTIONS.vat20,
                    rzlSteuercodeVat13: RZL_STEUERCODE_SUGGESTIONS.vat13,
                    rzlSteuercodeVat10: RZL_STEUERCODE_SUGGESTIONS.vat10,
                  }))
                }
              >
                {t('legalEntities.profile.rzl.useSuggested')}
              </Button>
            </div>
            <RzlDraftFormatNotice />
            <div className="grid gap-4 md:grid-cols-4">
              <div className="grid gap-2">
                <Label htmlFor="profile-rzl-firm-number">{t('legalEntities.profile.rzl.firmNumber')}</Label>
                <ProfileInput
                  errors={fieldErrors}
                  id="profile-rzl-firm-number"
                  maxLength={32}
                  value={form.rzlFirmNumber}
                  onChange={(event) =>
                    updateForm((current) => ({ ...current, rzlFirmNumber: event.target.value }))
                  }
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="profile-rzl-steuercode-20">{t('legalEntities.profile.rzl.steuercode20')}</Label>
                <ProfileInput
                  errors={fieldErrors}
                  id="profile-rzl-steuercode-20"
                  inputMode="numeric"
                  maxLength={4}
                  value={form.rzlSteuercodeVat20}
                  onChange={(event) =>
                    updateForm((current) => ({ ...current, rzlSteuercodeVat20: event.target.value }))
                  }
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="profile-rzl-steuercode-13">{t('legalEntities.profile.rzl.steuercode13')}</Label>
                <ProfileInput
                  errors={fieldErrors}
                  id="profile-rzl-steuercode-13"
                  inputMode="numeric"
                  maxLength={4}
                  value={form.rzlSteuercodeVat13}
                  onChange={(event) =>
                    updateForm((current) => ({ ...current, rzlSteuercodeVat13: event.target.value }))
                  }
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="profile-rzl-steuercode-10">{t('legalEntities.profile.rzl.steuercode10')}</Label>
                <ProfileInput
                  errors={fieldErrors}
                  id="profile-rzl-steuercode-10"
                  inputMode="numeric"
                  maxLength={4}
                  value={form.rzlSteuercodeVat10}
                  onChange={(event) =>
                    updateForm((current) => ({ ...current, rzlSteuercodeVat10: event.target.value }))
                  }
                />
              </div>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-md border border-border p-4">
            <div>
              <p className="text-sm font-medium text-foreground">{t('legalEntities.profile.rzl.enabledTitle')}</p>
              {profile.serializer_released ? null : (
                <p className="text-sm text-muted-foreground">{t('legalEntities.profile.rzl.notReleased')}</p>
              )}
            </div>
            <Checkbox
              checked={form.isEnabled}
              disabled={!profile.serializer_released && !form.isEnabled}
              onCheckedChange={(checked) =>
                updateForm((current) => ({ ...current, isEnabled: checked === true }))
              }
            />
          </div>
          {profile.export_missing_fields.length > 0 ? (
            <p className="text-sm text-warning">
              {t('legalEntities.profile.exportMissingLine', {
                fields: profile.export_missing_fields
                  .map((field) => formatRzlExportMissingField(field, t))
                  .join(', '),
              })}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('legalEntities.profile.unsupported.lead', {
            reason: t(
              `legalEntities.profile.unsupported.${unsupportedProfileReasonKey(form.profileCode, entity.country_iso)}`,
            ),
          })}
        </p>
      )}

      {supportsPurchaseExpenseAccount(form.profileCode, entity.country_iso) ? (
        <PurchaseExpenseAccountField
          value={form.purchaseExpenseAccount}
          errors={fieldErrors}
          onChange={(purchaseExpenseAccount) =>
            updateForm((current) => ({ ...current, purchaseExpenseAccount }))
          }
        />
      ) : null}

      <RoundingAccountFields
        systemCountry={findAccountingSystem(form.profileCode)?.country}
        account={form.roundingAccount}
        steuercode={form.roundingSteuercode}
        onChange={(patch) => updateForm((current) => ({ ...current, ...patch }))}
      />

      <StockAdjustmentAccountFields
        profileCode={form.profileCode}
        stockAccount={form.stockAdjustmentStockAccount}
        counterAccount={form.stockAdjustmentAccount}
        errors={fieldErrors}
        onChange={(patch) => updateForm((current) => ({ ...current, ...patch }))}
      />

      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <h3 id={PROFILE_MAPPINGS_ANCHOR} className="font-medium">{t('legalEntities.profile.mappings.title')}</h3>
          <InfoHint label={t('legalEntities.profile.mappings.infoAria')}>
              {t('legalEntities.profile.mappings.description')}
            </InfoHint>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-auto min-h-11 w-full whitespace-normal sm:ml-auto sm:w-auto"
            disabled={applicableSuggestions === 0}
            onClick={() =>
              updateForm((current) => ({
                ...current,
                mappingRules: applySuggestedRevenueAccounts(
                  profile.required_source_categories,
                  current.mappingRules,
                ),
              }))
            }
          >
            {t('legalEntities.profile.mappings.applySuggested')}
          </Button>
        </div>
        <AccountingMappingRulesList
          categories={mergeOptionalCategories(
            profile.required_source_categories,
            profile.optional_source_categories,
          )}
          optionalCategories={profile.optional_source_categories}
          mappingRules={form.mappingRules}
          errors={fieldErrors}
          onUpdateMappingField={updateMappingField}
        />
      </div>

      <p className="text-xs text-muted-foreground">{t('legalEntities.profile.version', { version })}</p>
    </div>
  )
}

function RevenueAccountField({
  category,
  rule,
  optional = false,
  errors,
  onUpdateMappingField,
}: {
  errors: ProfileFieldErrors
  category: SourceCategoryDefinition
  /** Optional extra-rate rows may stay empty: no missing styling or text. */
  optional?: boolean
  rule: AccountingMappingRule | undefined
  onUpdateMappingField: (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => void
}) {
  const { t } = useTranslation('settings')
  const value = rule?.revenueAccount ?? ''
  const isMissing = !optional && value.trim().length === 0
  const suggestion = category.suggestedRevenueAccount?.trim() ?? ''

  return (
    <div className="grid gap-1">
      <ProfileInput
        errors={errors}
        id={mappingInputIds(category).revenue}
        value={value}
        maxLength={9}
        aria-label={t('legalEntities.profile.mappings.revenueAccount')}
        aria-invalid={isMissing}
        className={cn('min-h-11', isMissing && 'border-destructive italic')}
        placeholder={suggestion}
        onChange={(event) =>
          onUpdateMappingField(category, {
            revenueAccount: event.target.value,
          })
        }
      />
      {isMissing ? (
        <span className="text-xs text-destructive">
          {t('legalEntities.profile.mappings.rowMissing')}
          {suggestion ? ` · ${t('legalEntities.profile.mappings.suggestion', { account: suggestion })}` : ''}
        </span>
      ) : null}
    </div>
  )
}

function AccountingMappingRuleCard({
  category,
  rule,
  optional,
  errors,
  onUpdateMappingField,
}: {
  errors: ProfileFieldErrors
  category: SourceCategoryDefinition
  rule: AccountingMappingRule | undefined
  optional: boolean
  onUpdateMappingField: (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => void
}) {
  const { t } = useTranslation('settings')
  const rowKey = `${category.key}:${category.taxMode}:${category.taxRate}`
  const inputIds = mappingInputIds(category)
  const treatment = rule?.taxTreatment ?? 'automatic'

  return (
    <li className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium text-sm">{getSourceCategoryLabel(category, t)}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {category.taxMode === 'MARGIN_SCHEME'
            ? t('legalEntities.profile.mappings.margin')
            : formatPercent(Number(category.taxRate))}
        </span>
      </div>
      <div className="grid gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor={inputIds.revenue}>{t('legalEntities.profile.mappings.revenueAccount')}</Label>
          <RevenueAccountField
            errors={errors}
            category={category}
            rule={rule}
            optional={optional}
            onUpdateMappingField={onUpdateMappingField}
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`mapping-treat-${rowKey}`}>{t('legalEntities.profile.mappings.treatment')}</Label>
          <Select
            value={treatment}
            onValueChange={(value) =>
              onUpdateMappingField(category, {
                taxTreatment: value as AccountingMappingRule['taxTreatment'],
                buKey: value === 'automatic' ? null : rule?.buKey ?? '',
              })
            }
          >
            <SelectTrigger id={`mapping-treat-${rowKey}`}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="automatic">{t('legalEntities.profile.mappings.automatic')}</SelectItem>
              <SelectItem value="manual_bu">{t('legalEntities.profile.mappings.manualBu')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={inputIds.buKey}>{t('legalEntities.profile.mappings.buKey')}</Label>
          <ProfileInput
            errors={errors}
            id={inputIds.buKey}
            value={rule?.buKey ?? ''}
            maxLength={8}
            disabled={treatment !== 'manual_bu'}
            onChange={(event) =>
              onUpdateMappingField(category, { buKey: event.target.value })
            }
          />
        </div>
      </div>
    </li>
  )
}

function AccountingMappingRulesList({
  categories,
  optionalCategories,
  mappingRules,
  errors,
  onUpdateMappingField,
}: {
  errors: ProfileFieldErrors
  categories: SourceCategoryDefinition[]
  optionalCategories: SourceCategoryDefinition[]
  mappingRules: AccountingMappingRule[]
  onUpdateMappingField: (
    category: SourceCategoryDefinition,
    updates: Partial<AccountingMappingRule>,
  ) => void
}) {
  const { t } = useTranslation('settings')
  const isMobile = useIsMobile()
  const isOptional = (category: SourceCategoryDefinition) =>
    optionalCategories.some((candidate) => isSameCategory(candidate, category))

  if (isMobile) {
    return (
      <ul className="space-y-3">
        {categories.map((category) => (
          <AccountingMappingRuleCard
            key={`${category.key}:${category.taxMode}:${category.taxRate}`}
            category={category}
            rule={findMappingRule(mappingRules, category)}
            optional={isOptional(category)}
            errors={errors}
            onUpdateMappingField={onUpdateMappingField}
          />
        ))}
      </ul>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t('legalEntities.profile.mappings.category')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.tax')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.revenueAccount')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.treatment')}</TableHead>
          <TableHead>{t('legalEntities.profile.mappings.buKey')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {categories.map((category) => {
          const rule = findMappingRule(mappingRules, category)
          return (
            <TableRow key={`${category.key}:${category.taxMode}:${category.taxRate}`}>
              <TableCell className="font-medium">{getSourceCategoryLabel(category, t)}</TableCell>
              <TableCell>
                {category.taxMode === 'MARGIN_SCHEME'
                  ? t('legalEntities.profile.mappings.margin')
                  : formatPercent(Number(category.taxRate))}
              </TableCell>
              <TableCell>
                <RevenueAccountField
                  category={category}
                  rule={rule}
                  optional={isOptional(category)}
                  errors={errors}
                  onUpdateMappingField={onUpdateMappingField}
                />
              </TableCell>
              <TableCell>
                <Select
                  value={rule?.taxTreatment ?? 'automatic'}
                  onValueChange={(value) =>
                    onUpdateMappingField(category, {
                      taxTreatment: value as AccountingMappingRule['taxTreatment'],
                      buKey: value === 'automatic' ? null : rule?.buKey ?? '',
                    })
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="automatic">{t('legalEntities.profile.mappings.automatic')}</SelectItem>
                    <SelectItem value="manual_bu">{t('legalEntities.profile.mappings.manualBu')}</SelectItem>
                  </SelectContent>
                </Select>
              </TableCell>
              <TableCell>
                <ProfileInput
                  errors={errors}
                  id={mappingInputIds(category).buKey}
                  aria-label={t('legalEntities.profile.mappings.buKey')}
                  value={rule?.buKey ?? ''}
                  maxLength={8}
                  disabled={(rule?.taxTreatment ?? 'automatic') !== 'manual_bu'}
                  onChange={(event) =>
                    onUpdateMappingField(category, { buKey: event.target.value })
                  }
                />
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function LegalEntitySellerForm({
  entity,
  onSaved,
}: {
  entity: LegalEntityRecord
  onSaved: (entity: LegalEntityRecord) => void
}) {
  const { t } = useTranslation('settings')
  const updateMutation = useUpdateLegalEntity()
  const [form, setForm] = React.useState<SellerFormState>(() => toFormState(entity))
  const lastSavedFormRef = React.useRef<SellerFormState>(toFormState(entity))
  /** The form as typed right now: a queued save reads it, not the snapshot from when it was triggered. */
  const formRef = React.useRef(form)
  const mountedRef = React.useRef(true)
  React.useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  const writeForm = React.useCallback((next: SellerFormState) => {
    formRef.current = next
    setForm(next)
  }, [])
  const [serverErrors, setServerErrors] = React.useState<SellerFieldErrors>({})
  const serverErrorsRef = React.useRef(serverErrors)
  const updateMutationRef = React.useRef(updateMutation)

  React.useEffect(() => {
    updateMutationRef.current = updateMutation
    serverErrorsRef.current = serverErrors
  })

  const [enqueueSave] = React.useState(createSaveQueue)

  const saveSellerSettings = React.useCallback(
    () =>
      enqueueSave(async () => {
        const saved = lastSavedFormRef.current
        const outcome = await saveSellerSnapshot({
          snapshot: keepSavedRequiredFields(formRef.current, saved, t),
          saved,
          country: entity.country_iso,
          serverErrors: serverErrorsRef.current,
          send: async (sendable) => {
            const changes = changedFields(
              buildUpdatePayload(entity.id, sendable),
              buildUpdatePayload(entity.id, saved),
            )
            // Only the id left: nothing but surrounding blanks differs.
            return Object.keys(changes).length > 1 ? updateMutationRef.current.mutateAsync(changes) : null
          },
          onServerIssues: (issues) => {
            // Also in the ref: a leave request waiting for this save reads it before the next render.
            serverErrorsRef.current = { ...serverErrorsRef.current, ...issues }
            setServerErrors((current) => ({ ...current, ...issues }))
          },
        })
        if (!outcome?.result) {
          return
        }
        const { sent, result } = outcome
        const adopt = (current: SellerFormState) =>
          adoptServerState({
            current,
            sent,
            saved,
            server: toFormState(result),
            normalized: SERVER_NORMALIZED_FIELDS,
          })
        // Also when a newer save is already waiting: the server has stored this one.
        lastSavedFormRef.current = adopt(sent)
        writeForm(adopt(formRef.current))
        // Also when a newer save is waiting, which may have nothing left to send.
        if (mountedRef.current) {
          onSaved(result)
        }
      }),
    [enqueueSave, entity.country_iso, entity.id, onSaved, t, writeForm],
  )

  const requiredErrors = getSellerRequiredErrors(form, t)

  const { saveStatus, triggerAutoSave, flush, hasPendingSave } = useDebouncedAutoSave<SellerFormState>({
    save: saveSellerSettings,
    // useAutoSaveLeaveGuard saves or asks before this form goes away (AUT-3390).
    saveOnLeave: false,
  })

  const fieldErrors: SellerFieldErrors = { ...serverErrors, ...validateSellerFields(form, entity.country_iso) }
  const hasFieldErrors = Object.keys({ ...fieldErrors, ...requiredErrors }).length > 0
  const leaveGuard = useAutoSaveLeaveGuard({
    flush,
    hasPendingSave,
    saveFailed: saveStatus === 'error',
    isInputInvalid: () =>
      Object.keys(validateSellerFields(form, entity.country_iso)).length > 0 ||
      Object.keys(serverErrorsRef.current).length > 0 ||
      // An untouched stored gap loses nothing on leaving; a typed one is never saved.
      (Object.keys(requiredErrors).length > 0 && JSON.stringify(form) !== JSON.stringify(lastSavedFormRef.current)),
  })

  const updateField = <K extends keyof SellerFormState>(key: K, value: SellerFormState[K]) => {
    setServerErrors((current) => {
      if (!(key in current)) return current
      const rest = { ...current }
      delete rest[key as SellerValidatedField]
      return rest
    })
    const next = { ...formRef.current, [key]: value }
    writeForm(next)
    triggerAutoSave(next)
  }

  const readiness = entity.seller_readiness

  return (
    <div className="space-y-6 rounded-lg border bg-card p-6 shadow-sm">
      <PurchaseLeaveDialog
        namespace="settings"
        open={leaveGuard.dialogOpen}
        onCancel={leaveGuard.cancel}
        onDiscard={leaveGuard.discard}
      />
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-center gap-1.5">
          <h2 className="font-medium">{entity.name}</h2>
          <InfoHint label={t('legalEntities.seller.countryInfoAria')}>
              {t('legalEntities.seller.countryInfo')}
            </InfoHint>
        </div>
        <DocumentSaveIndicator status={saveStatus} />
      </div>
      {hasFieldErrors ? (
        <p role="status" className="text-xs text-destructive">
          {t('legalEntities.seller.invalidFieldsNotSaved')}
        </p>
      ) : null}

      <div className="rounded-md border border-border bg-muted/50 p-4">
        <SellerReadinessBox readiness={readiness} countryIso={entity.country_iso} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <SellerNameField
          value={form.name}
          error={requiredErrors.name}
          onChange={(value) => updateField('name', value)}
        />

        <div className="grid gap-2">
          <Label htmlFor="seller-street">{t('legalEntities.seller.fields.street')}</Label>
          <Input
            id="seller-street"
            value={form.addressStreet}
            onChange={(event) => updateField('addressStreet', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-line2">{t('legalEntities.seller.fields.line2')}</Label>
          <Input
            id="seller-line2"
            value={form.addressLine2}
            onChange={(event) => updateField('addressLine2', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-zip">{t('legalEntities.seller.fields.zip')}</Label>
          <Input
            id="seller-zip"
            value={form.addressZip}
            onChange={(event) => updateField('addressZip', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-city">{t('legalEntities.seller.fields.city')}</Label>
          <Input
            id="seller-city"
            value={form.addressCity}
            onChange={(event) => updateField('addressCity', event.target.value)}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="seller-tax-number">
            {entity.country_iso === 'DE'
              ? t('legalEntities.seller.fields.taxNumberDe')
              : t('legalEntities.seller.fields.taxNumber')}
          </Label>
          <Input
            id="seller-tax-number"
            value={form.taxNumber}
            onChange={(event) => updateField('taxNumber', event.target.value)}
            {...sellerFieldA11y('taxNumber', fieldErrors)}
          />
          <SellerFieldError field="taxNumber" errors={fieldErrors} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-vat-id">
            {entity.country_iso === 'AT'
              ? t('legalEntities.seller.fields.vatIdAt')
              : t('legalEntities.seller.fields.vatIdDe')}
          </Label>
          <Input
            id="seller-vat-id"
            value={form.vatId}
            onChange={(event) => updateField('vatId', event.target.value)}
            {...sellerFieldA11y('vatId', fieldErrors)}
          />
          <SellerFieldError field="vatId" errors={fieldErrors} />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="seller-iban">{t('legalEntities.seller.fields.iban')}</Label>
          <Input
            id="seller-iban"
            value={form.iban}
            onChange={(event) => updateField('iban', event.target.value)}
            {...sellerFieldA11y('iban', fieldErrors)}
          />
          <SellerFieldError field="iban" errors={fieldErrors} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-bic">{t('legalEntities.seller.fields.bic')}</Label>
          <Input
            id="seller-bic"
            value={form.bic}
            onChange={(event) => updateField('bic', event.target.value)}
            {...sellerFieldA11y('bic', fieldErrors)}
          />
          <SellerFieldError field="bic" errors={fieldErrors} />
        </div>
        <div className="grid gap-2 md:col-span-2">
          <Label htmlFor="seller-bank-name">{t('legalEntities.seller.fields.bankName')}</Label>
          <Input
            id="seller-bank-name"
            value={form.bankName}
            onChange={(event) => updateField('bankName', event.target.value)}
          />
        </div>
        <LegalEntityBankAccounts legalEntityId={entity.id} />

        <div className="grid gap-2">
          <Label htmlFor="seller-email">{t('legalEntities.seller.fields.email')}</Label>
          <Input
            id="seller-email"
            type="email"
            value={form.email}
            onChange={(event) => updateField('email', event.target.value)}
            {...sellerFieldA11y('email', fieldErrors)}
          />
          <SellerFieldError field="email" errors={fieldErrors} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-phone">{t('legalEntities.seller.fields.phone')}</Label>
          <Input
            id="seller-phone"
            type="tel"
            autoComplete="tel"
            value={form.phone}
            onChange={(event) => updateField('phone', event.target.value)}
          />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="seller-registration-number">{t('legalEntities.seller.fields.registrationNumber')}</Label>
          <Input
            id="seller-registration-number"
            value={form.registrationNumber}
            onChange={(event) => updateField('registrationNumber', event.target.value)}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-registration-court">{t('legalEntities.seller.fields.registrationCourt')}</Label>
          <Input
            id="seller-registration-court"
            value={form.registrationCourt}
            onChange={(event) => updateField('registrationCourt', event.target.value)}
          />
        </div>

        <div className="grid gap-2 md:col-span-2">
          <Label htmlFor="seller-representatives">{t('legalEntities.seller.fields.representatives')}</Label>
          <Textarea
            id="seller-representatives"
            className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            value={form.representatives}
            onChange={(event) => updateField('representatives', event.target.value)}
          />
        </div>

        <div className="grid gap-2 md:col-span-2">
          <Label htmlFor="seller-rksv-mode">{t('legalEntities.seller.fields.rksvMode')}</Label>
          <Select
            value={form.rksvMode}
            onValueChange={(value) =>
              updateField('rksvMode', value as LegalEntityRecord['rksv_mode'])
            }
          >
            <SelectTrigger id="seller-rksv-mode">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="OFF">{t('legalEntities.seller.rksv.off')}</SelectItem>
              <SelectItem value="UNKNOWN">{t('legalEntities.seller.rksv.unknown')}</SelectItem>
              <SelectItem value="REQUIRED_EXTERNAL_KASSE">{t('legalEntities.seller.rksv.externalKasse')}</SelectItem>
              <SelectItem value="REQUIRED_ACP_RKSV" disabled>
                {t('legalEntities.seller.rksv.acpRksv')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="grid gap-2">
          <Label htmlFor="seller-payment-days" className={REQUIRED_LABEL_CLASS}>{t('legalEntities.seller.fields.paymentTermsDays')}</Label>
          <Input
            id="seller-payment-days"
            type="number"
            min={0}
            max={365}
            aria-required
            className="max-sm:min-h-11"
            aria-invalid={Boolean(requiredErrors.paymentTermsDays)}
            aria-describedby={requiredErrors.paymentTermsDays ? 'seller-payment-days-error' : undefined}
            value={form.paymentTermsDays}
            onChange={(event) => updateField('paymentTermsDays', event.target.value)}
          />
          {requiredErrors.paymentTermsDays ? (
            <p id="seller-payment-days-error" role="alert" className="text-xs text-destructive">
              {requiredErrors.paymentTermsDays}
            </p>
          ) : null}
        </div>
        <div className="grid gap-2">
          <Label htmlFor="seller-payment-text">{t('legalEntities.seller.fields.paymentTermsText')}</Label>
          <Textarea
            id="seller-payment-text"
            className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 text-base md:text-sm shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            value={form.paymentTermsText}
            onChange={(event) => updateField('paymentTermsText', event.target.value)}
          />
        </div>
      </div>
    </div>
  )
}

function LegalEntityNameField({
  value,
  error,
  existing,
  onChange,
  onOpenExisting,
}: {
  value: string
  error: string | null
  existing: LegalEntityRecord | undefined
  onChange: (value: string) => void
  onOpenExisting: (id: string) => void
}) {
  const { t } = useTranslation('settings')
  return (
    <div className="grid gap-2">
      <Label htmlFor="legal-entity-name" className={REQUIRED_LABEL_CLASS}>{t('legalEntities.create.nameLabel')}</Label>
      <Input
        id="legal-entity-name"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('legalEntities.create.namePlaceholder')}
        aria-required
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'legal-entity-name-error' : undefined}
      />
      {error ? (
        <p
          id="legal-entity-name-error"
          role="alert"
          className="flex flex-wrap items-center gap-x-3 text-sm text-destructive"
        >
          <span>{error}</span>
          {existing ? (
            <button
              type="button"
              className="min-h-11 font-medium underline underline-offset-4"
              onClick={() => onOpenExisting(existing.id)}
            >
              {t('legalEntities.create.openExisting')}
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  )
}

/** Form sections stay mounted while hidden so a pending autosave survives a section switch. */
function LegalEntityDetail({
  entity,
  section,
  onSaved,
}: {
  entity: LegalEntityRecord
  section: LegalEntitySection
  onSaved: (entity: LegalEntityRecord) => void
}) {
  return (
    <div className="space-y-4">
      <LegalEntitySectionNav entityId={entity.id} section={section} />
      <div hidden={section !== 'invoice-data'}>
        <LegalEntitySellerForm entity={entity} onSaved={onSaved} />
      </div>
      <div hidden={section !== 'shop-supplies'}>
        <ShopSuppliesCard entity={entity} onSaved={onSaved} />
      </div>
      {section === 'accounting' ? <LegalEntityAccountingSummary entity={entity} /> : null}
      <div hidden={section !== 'branding'}>
        <DocumentBrandingSettings entity={entity} />
      </div>
    </div>
  )
}

export function LegalEntitiesSettingsTab({ initialEntityId = null }: { initialEntityId?: string | null } = {}) {
  const { t } = useTranslation('settings')
  const { data: entities, isLoading } = useLegalEntities()
  const createMutation = useCreateLegalEntity()
  const updateMutation = useUpdateLegalEntity()
  const [name, setName] = React.useState('')
  const [countryIso, setCountryIso] = React.useState<'AT' | 'DE'>('AT')
  const { selectedEntityId, section, selectedEntity, setSelectedEntity, openEntity } =
    useSelectedLegalEntity(entities, initialEntityId)
  const [nameError, setNameError] = React.useState<string | null>(null)
  const [deactivateTarget, setDeactivateTarget] = React.useState<LegalEntityRecord | null>(null)

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault()
    if (createMutation.isPending) return
    if (!name.trim()) {
      setNameError(t('formErrors.nameRequired'))
      return
    }

    try {
      const created = await createMutation.mutateAsync({ name: name.trim(), countryIso })
      toast.success(t('legalEntities.toast.created'))
      setName('')
      guardedNavigation(() => {
        setSelectedEntity(created)
        openEntity(created.id, section)
      })
    } catch (error) {
      if (getErrorCode(error) === 'LEGAL_ENTITY_NAME_TAKEN') {
        setNameError(getErrorMessage(error, t('legalEntities.toast.createFailed')))
        return
      }
      toast.error(getErrorMessage(error, t('legalEntities.toast.createFailed')))
    }
  }

  /** Another entity replaces the form, so its waiting input is saved or asked about first. */
  const switchEntity = (id: string) => {
    if (id === selectedEntityId) return
    guardedNavigation(() => openEntity(id, section))
  }

  const existingByName = nameError
    ? (entities ?? []).find((entity) => entity.name === name.trim())
    : undefined

  const toggleActive = async (id: string, isActive: boolean) => {
    setDeactivateTarget(null)
    try {
      const updated = await updateMutation.mutateAsync({ id, isActive: !isActive })
      if (selectedEntityId === id) {
        setSelectedEntity(updated)
      }
      toast.success(
        isActive ? t('legalEntities.toast.deactivated') : t('legalEntities.toast.reactivated'),
      )
    } catch (error) {
      toast.error(getErrorMessage(error, t('legalEntities.toast.updateFailed')))
    }
  }

  if (isLoading) {
    return (
      <SettingsTabLoadingState className="min-h-[200px]" />
    )
  }

  return (
    <div className="space-y-6">
      <div className="rounded-lg border bg-card p-6 shadow-sm">
        <form onSubmit={handleCreate} noValidate className="grid gap-4 md:grid-cols-[1fr_160px_auto] md:items-end">
          <LegalEntityNameField
            value={name}
            error={nameError}
            existing={existingByName}
            onChange={(value) => {
              setName(value)
              setNameError(null)
            }}
            onOpenExisting={switchEntity}
          />
          <div className="grid gap-2">
            <div className="flex items-center gap-1.5">
              <Label htmlFor="legal-entity-country">{t('legalEntities.create.countryLabel')}</Label>
              <InfoHint label={t('legalEntities.create.countryInfoAria')}>
                  {t('legalEntities.create.countryInfo')}
                </InfoHint>
            </div>
            <Select value={countryIso} onValueChange={(value) => setCountryIso(value as 'AT' | 'DE')}>
              <SelectTrigger id="legal-entity-country">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AT">{t('legalEntities.create.countryAt')}</SelectItem>
                <SelectItem value="DE">{t('legalEntities.create.countryDe')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={createMutation.isPending}>
            {t('legalEntities.create.submit')}
          </Button>
        </form>
      </div>

      <LegalEntitiesList
        entities={entities ?? []}
        selectedEntityId={selectedEntityId ?? null}
        isUpdating={updateMutation.isPending}
        onSelect={switchEntity}
        onToggleActive={(id, isActive) => {
          const target = (entities ?? []).find((entity) => entity.id === id)
          if (isActive && target) {
            setDeactivateTarget(target)
            return
          }
          void toggleActive(id, isActive)
        }}
      />
      {deactivateTarget ? (
        <LegalEntityDeactivateDialog
          entity={deactivateTarget}
          isPending={updateMutation.isPending}
          onConfirm={(entity) => void toggleActive(entity.id, true)}
          onClose={() => setDeactivateTarget(null)}
        />
      ) : null}

      {selectedEntity && selectedEntity.id === selectedEntityId ? (
        <LegalEntityDetail
          key={selectedEntity.id}
          entity={selectedEntity}
          section={section}
          onSaved={setSelectedEntity}
        />
      ) : null}
    </div>
  )
}

function LegalEntitiesList({
  entities,
  selectedEntityId,
  isUpdating,
  onSelect,
  onToggleActive,
}: {
  entities: LegalEntityRecord[]
  selectedEntityId: string | null
  isUpdating: boolean
  onSelect: (id: string) => void
  onToggleActive: (id: string, isActive: boolean) => void
}) {
  const { t } = useTranslation('settings')
  const isMobile = useIsMobile()
  const renderReadiness = (entity: LegalEntityRecord) => (
    <ReadinessBadge
      isReady={entity.seller_readiness.is_ready}
      readyLabel={t('legalEntities.table.readyBadge')}
      incompleteLabel={t('legalEntities.table.incompleteBadge', {
        count: entity.seller_readiness.missing_fields.length,
      })}
      missingList={entity.seller_readiness.missing_fields
        .map((field) => formatMissingField(field, entity.country_iso, t))
        .join(', ')}
    />
  )
  const renderActive = (entity: LegalEntityRecord) => (
    <StatusBadge status={entity.is_active ? 'ACTIVE' : 'INACTIVE'} />
  )

  if (isMobile) {
    return (
      <ul className="divide-y rounded-lg border bg-card shadow-sm">
        {entities.map((entity) => (
          <li
            key={entity.id}
            className={cn(
              'flex items-start justify-between gap-3 p-3',
              entity.id === selectedEntityId && 'bg-muted/50',
            )}
          >
            <button
              type="button"
              aria-pressed={entity.id === selectedEntityId}
              onClick={() => onSelect(entity.id)}
              className="min-h-11 min-w-0 flex-1 space-y-1 text-left"
            >
              <span className="block break-words font-medium">{entity.name}</span>
              <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <span>{entity.country_iso}</span>
                <span className="inline-flex items-center gap-1">
                  <span>{t('legalEntities.table.readiness')}</span>
                  {renderReadiness(entity)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <span>{t('legalEntities.table.status')}</span>
                  {renderActive(entity)}
                </span>
              </span>
            </button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shrink-0"
              disabled={isUpdating}
              onClick={() => onToggleActive(entity.id, entity.is_active)}
            >
              {entity.is_active
                ? t('legalEntities.table.deactivate')
                : t('legalEntities.table.reactivate')}
            </Button>
          </li>
        ))}
      </ul>
    )
  }

  return (
    <div className="rounded-lg border bg-card shadow-sm">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t('legalEntities.table.name')}</TableHead>
            <TableHead>{t('legalEntities.table.country')}</TableHead>
            <TableHead>{t('legalEntities.table.readiness')}</TableHead>
            <TableHead>{t('legalEntities.table.status')}</TableHead>
            <TableHead className="text-right">{t('legalEntities.table.actions')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {entities.map((entity) => (
            <TableRow
              key={entity.id}
              data-state={entity.id === selectedEntityId ? 'selected' : undefined}
              className={entity.id === selectedEntityId ? 'bg-muted/50' : undefined}
              onClick={() => onSelect(entity.id)}
            >
              <TableCell className="font-medium">{entity.name}</TableCell>
              <TableCell>{entity.country_iso}</TableCell>
              <TableCell>{renderReadiness(entity)}</TableCell>
              <TableCell>{renderActive(entity)}</TableCell>
              <TableCell className="text-right">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isUpdating}
                  onClick={(event) => {
                    event.stopPropagation()
                    onToggleActive(entity.id, entity.is_active)
                  }}
                >
                  {entity.is_active
                    ? t('legalEntities.table.deactivate')
                    : t('legalEntities.table.reactivate')}
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
