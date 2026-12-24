import type { TFunction } from 'i18next'

export interface BankImportResult {
  importedCount: number
  importedCreditCount: number
  importedDebitCount: number
  importedReturnDebitCount: number
  duplicateCount: number
  skippedZeroCount: number
  rejectedFutureCount: number
  skippedPendingCount: number
  deduplicated: boolean
}

export type BankImportToast =
  | { kind: 'info'; message: string }
  | { kind: 'success'; message: string; showOpen: boolean }

/** Counts only newly imported entries, so the message matches the open list; a re-upload is a hint, not a success. */
export function bankImportToast(t: TFunction<'finance'>, result: BankImportResult): BankImportToast {
  const skipped = []
  if (result.skippedZeroCount > 0) {
    skipped.push(t('bankReconciliation.uploadZeroSkipped', { count: result.skippedZeroCount }))
  }
  if (result.rejectedFutureCount > 0) {
    skipped.push(t('bankReconciliation.uploadFutureRejected', { count: result.rejectedFutureCount }))
  }
  if (result.skippedPendingCount > 0) {
    skipped.push(t('bankReconciliation.uploadPendingSkipped', { count: result.skippedPendingCount }))
  }
  if (result.deduplicated) {
    const hint = t('bankReconciliation.uploadAlreadyImported')
    return { kind: 'info', message: skipped.length > 0 ? `${hint} ${skipped.join(', ')}.` : hint }
  }
  if (result.importedCount === 0) {
    const message =
      skipped.length > 0 ? `${skipped.join(', ')}.` : t('bankReconciliation.uploadNothingNew')
    return { kind: 'info', message }
  }
  const parts = []
  if (result.importedCreditCount > 0) {
    parts.push(t('bankReconciliation.uploadCredits', { count: result.importedCreditCount }))
  }
  if (result.importedReturnDebitCount > 0) {
    parts.push(t('bankReconciliation.uploadReturnDebits', { count: result.importedReturnDebitCount }))
  }
  if (result.importedDebitCount > 0) {
    parts.push(t('bankReconciliation.uploadDebitsSkipped', { count: result.importedDebitCount }))
  }
  if (result.duplicateCount > 0) {
    parts.push(t('bankReconciliation.uploadDuplicatesSkipped', { count: result.duplicateCount }))
  }
  parts.push(...skipped)
  return { kind: 'success', message: `${parts.join(', ')}.`, showOpen: result.importedCreditCount + result.importedReturnDebitCount > 0 }
}
