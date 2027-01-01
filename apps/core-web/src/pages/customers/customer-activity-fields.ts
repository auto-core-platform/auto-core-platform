/** Customer columns an audit entry can name, with the label key of the user-facing ones (AUT-2676). */
export const AUDIT_FIELD_LABEL_KEYS = {
  type: 'detail.fieldLabels.type',
  company_name: 'detail.fieldLabels.company_name',
  first_name: 'detail.fieldLabels.first_name',
  last_name: 'detail.fieldLabels.last_name',
  email: 'detail.fieldLabels.email',
  phone: 'detail.fieldLabels.phone',
  phone_numbers: 'detail.fieldLabels.phone_numbers',
  phone_kind: 'detail.fieldLabels.phone_kind',
  phone_note: 'detail.fieldLabels.phone_note',
  further_phones: 'detail.fieldLabels.further_phones',
  address_street: 'detail.fieldLabels.address_street',
  address_zip: 'detail.fieldLabels.address_zip',
  address_city: 'detail.fieldLabels.address_city',
  address_country: 'detail.fieldLabels.address_country',
  vat_id: 'detail.fieldLabels.vat_id',
  title: 'detail.fieldLabels.title',
  title_suffix: 'detail.fieldLabels.title_suffix',
  letter_salutation: 'detail.fieldLabels.letter_salutation',
  salutation: 'detail.fieldLabels.salutation',
  contact_email_ok: 'detail.fieldLabels.contact_email_ok',
  preferred_language: 'detail.fieldLabels.preferred_language',
  block_level: 'detail.fieldLabels.block_level',
  block_reason: 'detail.fieldLabels.block_reason',
  payment_terms_days: 'detail.fieldLabels.payment_terms_days',
  payment_terms_text: 'detail.fieldLabels.payment_terms_text',
  payment_mode: 'detail.fieldLabels.payment_mode',
  credit_limit: 'detail.fieldLabels.credit_limit',
  parts_discount_percent: 'detail.fieldLabels.parts_discount_percent',
  default_bill_to_customer_id: 'detail.fieldLabels.default_bill_to_customer_id',
  labor_price_group_id: 'detail.fieldLabels.labor_price_group_id',
  parts_price_group_id: 'detail.fieldLabels.parts_price_group_id',
  show_parts_discount: 'detail.fieldLabels.show_parts_discount',
  is_warranty_payer: 'detail.fieldLabels.is_warranty_payer',
  requires_order_number: 'detail.fieldLabels.requires_order_number',
  requires_approval: 'detail.fieldLabels.requires_approval',
  counter_collective_billing: 'detail.fieldLabels.counter_collective_billing',
  custom_fields: 'detail.fieldLabels.custom_fields',
  dunning_block: 'detail.fieldLabels.dunning_block',
  mail_stop: 'detail.fieldLabels.mail_stop',
  privacy_objection: 'detail.fieldLabels.privacy_objection',
} as const

export type AuditFieldName = keyof typeof AUDIT_FIELD_LABEL_KEYS

const isLabelledField = (field: unknown): field is AuditFieldName =>
  typeof field === 'string' && Object.hasOwn(AUDIT_FIELD_LABEL_KEYS, field)

/**
 * Names of the user-facing fields an audit entry changed. Technical columns (updatedAt, phone_digits, search_key …)
 * and unknown names are dropped, never shown raw; values (old or new) are never read (AUT-2665).
 */
export function auditChangedFieldNames(summary: Record<string, unknown>): AuditFieldName[] {
  const fields = summary.changed_fields
  if (!Array.isArray(fields)) return []
  return [...new Set(fields.filter(isLabelledField))]
}

/** An update card without a recognisable user-facing change says nothing and is hidden. */
export function hasVisibleChange(item: { type: string; summary: Record<string, unknown> }): boolean {
  if (item.type !== 'audit') return true
  const action = item.summary.action
  const isUpdate = typeof action === 'string' && action.toUpperCase() === 'UPDATE'
  return !isUpdate || auditChangedFieldNames(item.summary).length > 0
}
