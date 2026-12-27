import type { LegalEntityRecord } from '@/api/site-admin'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { SellerFormState } from './seller-form-state'

/** Label marker and input attribute of a field an invoice needs (mirrors the server's seller readiness). */
export function invoiceFieldMarker(required: boolean) {
  return {
    label: required ? REQUIRED_LABEL_CLASS : undefined,
    input: { 'aria-required': required || undefined },
  }
}

/** AT needs the UID; DE needs the tax number or the VAT ID, so each is required while the other is empty. */
export function taxIdentifierMarkers(
  country: LegalEntityRecord['country_iso'],
  form: Pick<SellerFormState, 'taxNumber' | 'vatId'>,
) {
  const either = country === 'DE'
  return {
    taxNumber: invoiceFieldMarker(either && !form.vatId.trim()),
    vatId: invoiceFieldMarker(!either || !form.taxNumber.trim()),
  }
}
