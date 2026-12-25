import type { TFunction } from 'i18next'
import type { SourceCategoryDefinition } from '@/api/site-admin'

export function formatMissingField(field: string, countryIso: 'AT' | 'DE', t: TFunction<'settings'>) {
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

export function formatRzlExportMissingField(field: string, t: TFunction<'settings'>) {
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

export function formatProfileMissingField(field: string, t: TFunction<'settings'>) {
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

export function formatProfileMissingFields(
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
