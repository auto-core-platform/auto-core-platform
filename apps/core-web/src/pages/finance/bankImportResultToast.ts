import type { TFunction } from 'i18next'

export interface BankImportResult {
  creditEntries: number
  debitEntries: number
  duplicateCount: number
  importedCount: number
  deduplicated: boolean
}

export type BankImportToast =
  | { kind: 'info'; message: string }
  | { kind: 'success'; message: string; showOpen: boolean }

/** Separates credits to reconcile, skipped debits and duplicates; a re-upload of the same file is a hint, not a success. */
export function bankImportToast(t: TFunction<'finance'>, result: BankImportResult): BankImportToast {
  if (result.deduplicated || result.importedCount === 0) {
    return { kind: 'info', message: t('bankReconciliation.uploadAlreadyImported') }
  }
  const parts = [t('bankReconciliation.uploadCredits', { count: result.creditEntries })]
  if (result.debitEntries > 0) {
    parts.push(t('bankReconciliation.uploadDebitsSkipped', { count: result.debitEntries }))
  }
  if (result.duplicateCount > 0) {
    parts.push(t('bankReconciliation.uploadDuplicatesSkipped', { count: result.duplicateCount }))
  }
  return { kind: 'success', message: `${parts.join(', ')}.`, showOpen: result.creditEntries > 0 }
}
