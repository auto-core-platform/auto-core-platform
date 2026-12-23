import { isValidBic, isValidIban } from '@/lib/legal-entity-seller-validation'

export type VendorBankField = 'iban' | 'bic'
export type VendorBankErrorCode = 'VENDOR_IBAN_INVALID' | 'VENDOR_BIC_INVALID'
export type VendorBankErrors = Partial<Record<VendorBankField, VendorBankErrorCode>>

const CODE_BY_FIELD: Record<VendorBankField, VendorBankErrorCode> = {
  iban: 'VENDOR_IBAN_INVALID',
  bic: 'VENDOR_BIC_INVALID',
}

/** Same rules as the API (IBAN check digits, BIC shape). An empty field is valid: it clears the value. */
export function validateVendorBank(draft: Record<VendorBankField, string>): VendorBankErrors {
  const errors: VendorBankErrors = {}
  if (draft.iban.trim() !== '' && !isValidIban(draft.iban)) errors.iban = CODE_BY_FIELD.iban
  if (draft.bic.trim() !== '' && !isValidBic(draft.bic)) errors.bic = CODE_BY_FIELD.bic
  return errors
}

/** Validates the fields about to be sent; unchanged ones are not judged. */
export function validateVendorBankChanges(changes: Partial<Record<VendorBankField, string>>): VendorBankErrors {
  return validateVendorBank({ iban: changes.iban ?? '', bic: changes.bic ?? '' })
}

/** Maps the API `field_issues` to field errors; unknown fields are ignored. */
export function vendorBankErrorsFromIssues(issues: ReadonlyArray<{ field: string }>): VendorBankErrors {
  const errors: VendorBankErrors = {}
  for (const issue of issues) {
    if (issue.field === 'iban' || issue.field === 'bic') errors[issue.field] = CODE_BY_FIELD[issue.field]
  }
  return errors
}

/** IBAN in blocks of four for reading; the stored value is compact. */
export function formatIban(iban: string | null | undefined): string {
  return (iban ?? '').replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')
}

export function toBankDraft(vendor: { iban?: string | null; bic?: string | null }): Record<VendorBankField, string> {
  return { iban: formatIban(vendor.iban), bic: vendor.bic ?? '' }
}

/** Compact and upper-case, as the API stores it: spacing alone is not a change. */
export function toBankPayload(draft: Record<VendorBankField, string>): Record<VendorBankField, string> {
  const compact = (value: string) => value.replace(/\s+/g, '').toUpperCase()
  return { iban: compact(draft.iban), bic: compact(draft.bic) }
}
