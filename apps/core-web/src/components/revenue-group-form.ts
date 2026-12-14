import { normalizeApiError } from '@/api/api-error'

export type RevenueGroupField = 'name' | 'account_number' | 'tax_rate'
export type RevenueGroupFieldErrors = Partial<Record<RevenueGroupField, string>>

/** Error code for a field left blank (or whitespace only), shared by the client check and the API issue. */
export const BLANK_CODE = 'REVENUE_GROUP_FIELD_BLANK'

/** Error code for an account number that is not 1 to 9 digits (same as the API). */
export const ACCOUNT_FORMAT_CODE = 'ACCOUNTING_ACCOUNT_NUMBER_INVALID'

/** Client mirror of the API account rule: digits only, 1 to 9 characters; empty is handled by the blank check. */
export function accountFormatError(accountNumber: string): string | undefined {
  const value = accountNumber.trim()
  return value !== '' && !/^[0-9]{1,9}$/.test(value) ? ACCOUNT_FORMAT_CODE : undefined
}

/** Client mirror of the API rules: whitespace-only values are blank, the account must be 1 to 9 digits. */
export function blankFieldErrors(values: Pick<Record<RevenueGroupField, string>, 'name' | 'account_number'>): RevenueGroupFieldErrors {
  const errors: RevenueGroupFieldErrors = {}
  if (values.name.trim() === '') errors.name = BLANK_CODE
  if (values.account_number.trim() === '') errors.account_number = BLANK_CODE
  else if (accountFormatError(values.account_number)) errors.account_number = ACCOUNT_FORMAT_CODE
  return errors
}

/** Groups that share the new account with another tax rate (API warning on create); empty when none. */
export function sharedAccountGroupNames(created: unknown): string[] {
  const warnings = (created as { warnings?: Array<{ code?: string; group_names?: string[] }> } | null)?.warnings
  return warnings?.find((warning) => warning.code === 'REVENUE_GROUP_ACCOUNT_SHARED_TAX_RATE')?.group_names ?? []
}

/** Maps an API create error to field error codes (400 field issues, 409 duplicate name); `{}` when not field-bound. */
export function revenueGroupFieldErrorsFromApi(error: unknown): RevenueGroupFieldErrors {
  const normalized = normalizeApiError(error)
  if (!normalized) return {}
  if (normalized.code === 'REVENUE_GROUP_NAME_TAKEN') return { name: normalized.code }
  const errors: RevenueGroupFieldErrors = {}
  for (const { field, code } of normalized.violations) {
    if ((field === 'name' || field === 'account_number' || field === 'tax_rate') && code) errors[field] = code
  }
  return errors
}

/** Name of another revenue group that already uses this account number (trimmed compare), or null. */
export function accountNumberOwner(
  groups: ReadonlyArray<{ name: string; account_number: string }> | undefined,
  accountNumber: string,
): string | null {
  const wanted = accountNumber.trim()
  if (wanted === '') return null
  return groups?.find((group) => group.account_number.trim() === wanted)?.name ?? null
}
