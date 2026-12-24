import type { TFunction } from 'i18next'
import { hasBalanceDifference } from '@/components/finance/bank-balance-difference'
import { formatCurrency } from '@/lib/format'

export interface BankImportResult {
  importedCount: number
  importedCreditCount: number
  importedDebitCount: number
  importedReturnDebitCount: number
  duplicateCount: number
  skippedZeroCount: number
  rejectedFutureCount: number
  balanceDifference?: string | null
  skippedPendingCount: number
  deduplicated: boolean
}

export type BankImportToast =
  | { kind: 'info'; message: string }
  | { kind: 'success' | 'warning'; message: string; showOpen: boolean }

/** Counts only newly imported entries, so the message matches the open list; a re-upload is a hint, not a success. */
export function bankImportToast(t: TFunction<'finance'>, result: BankImportResult): BankImportToast {
  const summary = importSummary(t, result)
  const difference = result.balanceDifference
  if (result.deduplicated || !hasBalanceDifference(difference)) return summary
  const warning = t('bankReconciliation.uploadBalanceDifference', { amount: formatCurrency(difference) })
  return {
    kind: 'warning',
    message: `${warning} ${summary.message}`,
    showOpen: 'showOpen' in summary && summary.showOpen,
  }
}

function skippedParts(t: TFunction<'finance'>, result: BankImportResult): string[] {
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
  return skipped
}

function importSummary(t: TFunction<'finance'>, result: BankImportResult): BankImportToast {
  const skipped = skippedParts(t, result)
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
