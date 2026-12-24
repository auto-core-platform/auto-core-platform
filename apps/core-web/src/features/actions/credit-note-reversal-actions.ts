import type { TFunction } from 'i18next'
import { Download, Undo2 } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type CreditNoteReversalContext = {
  onReverse: () => Promise<void>
  onDownload: () => Promise<void>
}

/** "Gutschrift stornieren" (AUT-2954); `warnings` are the facts the person confirms with it. */
export function createCreditNoteReverseAction(
  t: TFunction<'finance'>,
  { eligible, warnings }: { eligible: boolean; warnings: readonly string[] },
): EntityActionDefinition<{ id: string }, CreditNoteReversalContext> {
  return {
    id: ENTITY_ACTION_IDS.creditNoteReverse,
    kind: 'run',
    label: t('creditNotes.reversal.action'),
    searchKeywords: 'storno gegenbeleg irrtum reverse cancel',
    icon: Undo2,
    destructive: true,
    confirm: {
      title: t('creditNotes.reversal.confirmTitle'),
      description: [t('creditNotes.reversal.confirmDescription'), ...warnings].join(' '),
      confirmLabel: t('creditNotes.reversal.confirm'),
      cancelLabel: t('actions.cancel'),
    },
    isAllowed: (access) => can(access, 'credit_note.void'),
    isEnabled: () => eligible,
    run: (_record, { onReverse }) => onReverse(),
  }
}

export function createCreditNoteReversalPdfAction(
  t: TFunction<'finance'>,
  reversed: boolean,
): EntityActionDefinition<{ id: string }, CreditNoteReversalContext> {
  return {
    id: ENTITY_ACTION_IDS.creditNoteReversalPdf,
    kind: 'run',
    label: t('creditNotes.reversal.downloadPdf'),
    icon: Download,
    isAllowed: (access) => can(access, 'credit_note.read'),
    isEnabled: () => reversed,
    run: (_record, { onDownload }) => onDownload(),
  }
}
