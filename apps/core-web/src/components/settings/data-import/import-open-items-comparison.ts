import type { ImportJob } from '@/api/imports'

export type OpenItemsComparison = NonNullable<ImportJob['totals']['open_items_comparison']>

/** The dry-run comparison with the current open items; null when there is nothing to compare with. */
export function openItemsComparison(job: ImportJob | null): OpenItemsComparison | null {
  const comparison = job?.totals.open_items_comparison
  return comparison && comparison.current_count > 0 ? comparison : null
}

export function needsSnapshotConfirmation(job: ImportJob | null): boolean {
  const comparison = openItemsComparison(job)
  return Boolean(comparison?.large_drop || comparison?.source_changed)
}
