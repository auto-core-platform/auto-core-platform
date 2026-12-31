/** Names of the missing data, as the forms of customer and company call them. */
const FIELD_LABEL_KEY = {
  company_name: 'customers:dialog.companyName',
  first_name: 'customers:dialog.firstName',
  last_name: 'customers:dialog.lastName',
  address_street: 'customers:dialog.street',
  address_zip: 'customers:dialog.zip',
  address_city: 'customers:dialog.city',
  address_country: 'customers:dialog.country',
  vat_id: 'customers:dialog.vatId',
  name: 'settings:legalEntities.seller.fields.legalName',
  tax_number_or_vat_id: 'settings:legalEntities.seller.missing.taxNumberOrVatId',
  payment_terms_days: 'settings:legalEntities.seller.missing.paymentTermsDays',
  mapping_rules: 'settings:legalEntities.profile.missing.mappingRules',
  buyer_reference: 'common:eInvoice.fields.buyer_reference',
  'buyer.electronic_address': 'common:eInvoice.fields.electronic_address',
  'buyer.name': 'common:eInvoice.fields.name',
  'buyer.address': 'common:eInvoice.fields.address',
} as const

type FieldLabelKey = (typeof FIELD_LABEL_KEY)[keyof typeof FIELD_LABEL_KEY]

const isKnownField = (field: string): field is keyof typeof FIELD_LABEL_KEY => field in FIELD_LABEL_KEY

/** "Straße, PLZ"; a field without a label is left out, never shown as its key. */
export function missingFieldNames(fields: readonly string[] | undefined, t: (key: FieldLabelKey) => string): string {
  return (fields ?? []).filter(isKnownField).map((field) => t(FIELD_LABEL_KEY[field])).join(', ')
}
