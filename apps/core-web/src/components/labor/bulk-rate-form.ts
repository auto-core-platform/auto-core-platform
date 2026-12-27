import type { BulkLaborRatePayload } from '@/api/labor'

export type BulkRateMode = NonNullable<BulkLaborRatePayload['mode']>

export type BulkRateFormState = {
  mode: BulkRateMode
  value: string
  /** ISO date the new rate starts on. */
  validFrom: string
  includeCategories: boolean
  /** Ticked current rates; null = the server's default (the standard rate only). */
  includeRates: number[] | null
}

/** Parses "-5", "95,5" or "95.5" (at most two decimals); null when unreadable or out of range for the mode. */
export function parseBulkValue(mode: BulkRateMode, input: string): number | null {
  const normalized = input.trim().replace(',', '.')
  if (!/^-?\d+(\.\d{1,2})?$/.test(normalized)) return null
  const value = Number(normalized)
  if (mode === 'SET') return value > 0 ? value : null
  if (value === 0) return null
  return mode === 'PERCENT' && (value < -99 || value > 1000) ? null : value
}

const VALUE_FIELD = { SET: 'hourlyRate', PERCENT: 'percent', AMOUNT: 'amount' } as const

/** The request without `dryRun`; null while the value or the date is not usable. */
export function bulkRatePayload(form: BulkRateFormState, filter: { search: string; categoryId: string }, today: string): Omit<BulkLaborRatePayload, 'dryRun'> | null {
  const value = parseBulkValue(form.mode, form.value)
  if (value === null || !form.validFrom || form.validFrom < today) return null
  return {
    mode: form.mode,
    [VALUE_FIELD[form.mode]]: value,
    validFrom: form.validFrom,
    includeCategories: form.includeCategories,
    includeRates: form.includeRates ?? undefined,
    search: filter.search || undefined,
    categoryId: filter.categoryId || undefined,
  }
}

/** The ticked rates after toggling one, starting from what the preview shows. */
export function toggleRate(groups: ReadonlyArray<{ oldRate: number; selected: boolean }>, rate: number): number[] {
  return groups.filter((group) => (group.oldRate === rate ? !group.selected : group.selected)).map((group) => group.oldRate)
}
