import type { TFunction } from 'i18next'
import type { UseFormSetError } from 'react-hook-form'
import { getBadRequestFields, getErrorMessage, normalizeApiError } from '@/api/api-error'
import type { Customer } from '@/api/types'
import { toCreditLimit, toDiscountPercent, toPaymentTermsDays, toPaymentTermsText } from './customer-payment-terms'

/**
 * The body to send for the customer form. The e-mail is optional: a blank field means no address (null clears it on an
 * edit, a new customer just has none). A changed address withdraws the advisor's confirmation (ADR-0025 §8), so the
 * flag is not sent as true then.
 */
export function buildCustomerPayload(formData: Partial<Customer>, existing?: Customer): Partial<Customer> {
  const email = formData.email?.trim() ?? ''
  const payload = {
    ...formData,
    email: email || (existing ? null : undefined),
    payment_terms_days: toPaymentTermsDays(formData.payment_terms_days, !!existing),
    payment_terms_text: toPaymentTermsText(formData.payment_terms_text, !!existing),
    // AUT-4520: no choice on a new customer means the company setting applies.
    payment_mode: formData.payment_mode || undefined,
    credit_limit: toCreditLimit(formData.credit_limit, !!existing) as unknown as string | null | undefined,
    parts_discount_percent: toDiscountPercent(formData.parts_discount_percent, !!existing) as unknown as
      | string
      | null
      | undefined,
  }
  delete payload.legacy_ids
  // A company has no personal salutation: switching a person to a company clears what the hidden fields still hold.
  if (payload.type === 'COMPANY') {
    Object.assign(payload, { salutation: null, title: null, title_suffix: null, letter_salutation: null })
  }
  return existing && email !== (existing.email ?? '') ? { ...payload, contact_email_ok: false } : payload
}

/** AUT-2827: without the payment-terms permission the form's copy must not travel: it may be stale by now. */
export function withoutPaymentTerms(payload: Partial<Customer>): Partial<Customer> {
  const rest = { ...payload }
  delete rest.payment_terms_days
  delete rest.payment_terms_text
  delete rest.payment_mode
  delete rest.credit_limit
  delete rest.parts_discount_percent
  return rest
}

/** Domain codes that belong to one form field: the field shows the code's own text (errors:codes.<CODE>). */
const CODE_FIELDS: Readonly<Record<string, keyof Customer & string>> = {
  CUSTOMER_VAT_ID_INVALID: 'vat_id',
}

/** Marks the fields a 400 refused on the form and returns how many it marked (0: the error names no form field). */
export function markRefusedFields(
  error: unknown,
  fieldNames: readonly string[],
  setError: UseFormSetError<Partial<Customer>>,
  t: TFunction<'customers'>,
): number {
  const codeField = CODE_FIELDS[normalizeApiError(error)?.code ?? '']
  if (codeField && fieldNames.includes(codeField)) {
    setError(codeField, { type: 'server', message: getErrorMessage(error, t('dialog.errors.invalid')) })
    return 1
  }
  const refused = getBadRequestFields(error).filter((field): field is keyof Customer & string => fieldNames.includes(field))
  refused.forEach((field) =>
    setError(field, { type: 'server', message: t(field === 'email' ? 'dialog.errors.email' : 'dialog.errors.invalid') }),
  )
  return refused.length
}
