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

/** Maps the API `field_issues` to field errors; unknown fields are ignored. */
export function vendorBankErrorsFromIssues(issues: ReadonlyArray<{ field: string }>): VendorBankErrors {
  const errors: VendorBankErrors = {}
  for (const issue of issues) {
    if (issue.field === 'iban' || issue.field === 'bic') errors[issue.field] = CODE_BY_FIELD[issue.field]
  }
  return errors
}

export type VendorBankConfirmation = { contactName: string; confirmedOn: string }

const compactIban = (iban: string) => iban.replace(/\s+/g, '').toUpperCase()

/** Replacing or clearing a stored IBAN needs the phone confirmation (AUT-3702). */
export function needsIbanConfirmation(stored: string | null | undefined, draft: string): boolean {
  return Boolean(stored) && compactIban(stored ?? '') !== compactIban(draft)
}

/** Today in the browser's calendar as YYYY-MM-DD. */
export function todayIso(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function isConfirmationComplete({ contactName, confirmedOn }: VendorBankConfirmation): boolean {
  return contactName.trim() !== '' && confirmedOn !== '' && confirmedOn <= todayIso()
}

/** IBAN in blocks of four for reading; the stored value is compact. */
export function formatIban(iban: string | null | undefined): string {
  return (iban ?? '').replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ')
}
