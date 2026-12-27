import type { ImportJob } from '@/api/imports'

/** Dry-run counts with the "same customer" rows moved out of the new ones. */
export function totalsWithChoices(job: ImportJob | null, moved: number) {
  const updates = (job?.options as { update_existing?: boolean } | undefined)?.update_existing === true
  return {
    create: (job?.totals.create ?? 0) - moved,
    update: (job?.totals.update ?? 0) + (updates ? moved : 0),
    skip: (job?.totals.skip ?? 0) + (updates ? 0 : moved),
  }
}

export function hasValidImportRow(job: ImportJob): boolean {
  return (job.totals?.rows ?? 0) > (job.totals?.error ?? 0)
}

/** Rows the apply will write, when error rows make it fewer than the file holds; else null. */
export function partialImportCount(job: ImportJob, moved: number): number | null {
  if (job.status !== 'DRY_RUN_DONE' || (job.totals.error ?? 0) === 0) return null
  const { create, update } = totalsWithChoices(job, moved)
  return create + update > 0 ? create + update : null
}

/** Nothing is left to apply: the apply button goes away. */
export function isApplyFinished(job: ImportJob): boolean {
  if (job.status === 'APPLYING') return !job.stalled
  if (job.status !== 'APPLIED') return false
  const options = job.options as { technical_error_rows?: number } | undefined
  return (options?.technical_error_rows ?? 0) === 0
}

export type ApplyBlockReason = 'noValidRows' | 'rerun' | 'running'

/** Why the apply button of a dry run is disabled. */
export function applyBlockReason(
  job: ImportJob,
  state: { dryRunStale: boolean; isApplying: boolean },
): ApplyBlockReason {
  if (state.isApplying) return 'running'
  if (job.status === 'DRY_RUN_DONE' && !state.dryRunStale && !hasValidImportRow(job)) {
    return 'noValidRows'
  }
  return 'rerun'
}
