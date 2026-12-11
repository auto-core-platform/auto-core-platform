import { normalizeApiError } from '@/api/api-error'

export type RevenueGroupField = 'name' | 'account_number'
export type RevenueGroupFieldErrors = Partial<Record<RevenueGroupField, string>>

/** Error code for a field left blank (or whitespace only), shared by the client check and the API issue. */
export const BLANK_CODE = 'REVENUE_GROUP_FIELD_BLANK'

/** Client mirror of the API trim rule: whitespace-only values are blank. */
export function blankFieldErrors(values: Record<RevenueGroupField, string>): RevenueGroupFieldErrors {
  const errors: RevenueGroupFieldErrors = {}
  if (values.name.trim() === '') errors.name = BLANK_CODE
  if (values.account_number.trim() === '') errors.account_number = BLANK_CODE
  return errors
}

/** Maps an API create error to field error codes (400 field issues, 409 duplicate name); `{}` when not field-bound. */
export function revenueGroupFieldErrorsFromApi(error: unknown): RevenueGroupFieldErrors {
  const normalized = normalizeApiError(error)
  if (!normalized) return {}
  if (normalized.code === 'REVENUE_GROUP_NAME_TAKEN') return { name: normalized.code }
  const errors: RevenueGroupFieldErrors = {}
  for (const { field, code } of normalized.violations) {
    if ((field === 'name' || field === 'account_number') && code) errors[field] = code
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
