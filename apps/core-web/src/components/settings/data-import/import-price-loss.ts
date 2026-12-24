import type { ImportJob } from '@/api/imports'

export type ImportPriceCheck = 'BELOW_COST' | 'NO_MARKUP'

/** Why a dry-run row needs a loss confirmation, or null when it does not. */
export function rowPriceCheck(row: { normalized?: unknown }): ImportPriceCheck | null {
  const check = (row.normalized as { price_check?: unknown } | null | undefined)?.price_check
  return check === 'BELOW_COST' || check === 'NO_MARKUP' ? check : null
}

/** Rows of a dry run that are priced below cost or without markup. */
export function priceLossCount(job: ImportJob | null): number {
  return (job?.totals.price_below_cost ?? 0) + (job?.totals.price_no_markup ?? 0)
}
