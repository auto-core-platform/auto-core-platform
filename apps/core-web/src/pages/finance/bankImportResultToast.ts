import type { TFunction } from 'i18next'

export interface BankImportResult {
  importedCount: number
  importedCreditCount: number
  importedDebitCount: number
  duplicateCount: number
  deduplicated: boolean
}

export type BankImportToast =
  | { kind: 'info'; message: string }
  | { kind: 'success'; message: string; showOpen: boolean }

/** Counts only newly imported entries, so the message matches the open list; a re-upload is a hint, not a success. */
export function bankImportToast(t: TFunction<'finance'>, result: BankImportResult): BankImportToast {
  if (result.deduplicated) {
    return { kind: 'info', message: t('bankReconciliation.uploadAlreadyImported') }
  }
  if (result.importedCount === 0) {
    return { kind: 'info', message: t('bankReconciliation.uploadNothingNew') }
  }
  const parts = []
  if (result.importedCreditCount > 0) {
    parts.push(t('bankReconciliation.uploadCredits', { count: result.importedCreditCount }))
  }
  if (result.importedDebitCount > 0) {
    parts.push(t('bankReconciliation.uploadDebitsSkipped', { count: result.importedDebitCount }))
  }
  if (result.duplicateCount > 0) {
    parts.push(t('bankReconciliation.uploadDuplicatesSkipped', { count: result.duplicateCount }))
  }
  return { kind: 'success', message: `${parts.join(', ')}.`, showOpen: result.importedCreditCount > 0 }
}
