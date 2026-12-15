import { normalizeApiError } from '@/api/api-error'
import { i18n } from '@/lib/i18n'

export type LoanerLimitField = 'dailyRateCents' | 'feeCents' | 'odometerIn'

/** Coded 400s of the loaner limits (AUT-2513): field -> error code, shown at the input via `errors:codes.<code>`. */
export type LoanerLimitIssues = Partial<Record<LoanerLimitField, string>>

const LIMIT_CODES: Record<LoanerLimitField, string> = {
  dailyRateCents: 'LOANER_DAILY_RATE_TOO_LARGE',
  feeCents: 'LOANER_FEE_TOO_LARGE',
  odometerIn: 'LOANER_ODOMETER_TOO_LARGE',
}

/** The limit issues of a failed save; empty when the error is something else (then the toast applies). */
export function loanerLimitIssues(error: unknown): LoanerLimitIssues {
  const issues: LoanerLimitIssues = {}
  for (const violation of normalizeApiError(error)?.violations ?? []) {
    const field = violation.field as LoanerLimitField
    if (LIMIT_CODES[field] && violation.code === LIMIT_CODES[field]) issues[field] = violation.code
  }
  return issues
}

/** Localized text of a limit code, shown at the input. */
export function loanerLimitMessage(code: string): string {
  return i18n.t(`errors:codes.${code}`, { defaultValue: '' })
}
