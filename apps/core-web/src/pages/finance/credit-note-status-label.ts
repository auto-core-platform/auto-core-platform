import type { TFunction } from 'i18next'

/** A reversed credit note reads "Storniert"; the shared REVERSED label means a returned payment. */
export function creditNoteStatusLabel(t: TFunction<'finance'>, status: string): string | undefined {
  return status === 'REVERSED' ? t('creditNotes.reversal.status') : undefined
}
