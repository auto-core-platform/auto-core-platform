import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { toast } from 'sonner'
import {
  useFinalizeCreditNote,
  useVoidCreditNote,
  type CreditNoteResponseDto,
} from '@/api/useCreditNotes'
import { useAccess } from '@/access/use-access'
import { canManageCreditNotes } from '@/lib/credit-note-quantity'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { runAfterSave } from '@/components/document-save/runAfterSave'
import type { CreditNoteDraft } from './useCreditNoteDraft'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

/** Message for the first reason that blocks finalizing the draft; null when it may go ahead. */
function finalizeBlocker(draft: CreditNoteDraft, t: TFunction<'finance'>): string | null {
  if (!draft.reason.trim()) return t('creditNotes.detail.toast.reasonRequired')
  if (draft.dateBeforeInvoice) return t('creditNotes.detail.toast.fixDate')
  if (draft.hasInvalidLines) return t('creditNotes.detail.toast.fixQuantities')
  return null
}

/** Finalize and void of a credit note draft, with their confirmation dialog state. */
export function useCreditNoteActions(creditNote: CreditNoteResponseDto | undefined, draft: CreditNoteDraft) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const finalizeCreditNote = useFinalizeCreditNote()
  const voidCreditNote = useVoidCreditNote()
  const { open: finalizeOpen, onOpenChange: setFinalizeOpen } = useActionDialogParam(ENTITY_ACTION_IDS.creditNoteFinalize)

  /** One finalize at a time: a second confirm while the first still saves must not start another. */
  const finalizing = useRef(false)

  const handleFinalize = async () => {
    if (!creditNote || finalizing.current || holdsForInvalidDate()) return

    const blocker = finalizeBlocker(draft, t)
    if (blocker) {
      toast.error(blocker)
      return
    }

    finalizing.current = true
    // Save first: an autosave that is waiting or running is flushed, never dropped (AUT-2641).
    await runAfterSave(
      draft.flush,
      async () => {
        try {
          const expectedVersion = await draft.saveDraft(
            { date: draft.date, reason: draft.reason, lines: draft.lines, version: draft.version },
            new AbortController().signal,
          )

          await finalizeCreditNote.mutateAsync({
            id: creditNote.id,
            payload: {
              expectedVersion,
              idempotencyKey: generateId(),
            },
          })
          toast.success(t('creditNotes.detail.toast.finalized'))
          setFinalizeOpen(false)
        } catch (finalizeError: unknown) {
          toast.error(getErrorMessage(finalizeError, t('creditNotes.detail.toast.finalizeFailed')))
        }
      },
      t('creditNotes.detail.toast.resolveAutosave'),
    ).finally(() => {
      finalizing.current = false
    })
  }

  const handleVoid = async () => {
    if (!creditNote) return
    try {
      await voidCreditNote.mutateAsync({
        id: creditNote.id,
        payload: { expectedVersion: draft.version },
      })
      // Nothing left to save on a voided note.
      draft.clearPendingSave()
      toast.success(t('creditNotes.detail.toast.voided'))
      navigate(APP_ROUTE_PATHS.salesInvoiceDetail.replace(':id', creditNote.originalInvoiceId))
    } catch (voidError: unknown) {
      toast.error(getErrorMessage(voidError, t('creditNotes.detail.toast.voidFailed')))
    }
  }

  return {
    finalizeOpen,
    setFinalizeOpen,
    handleFinalize,
    handleVoid,
    finalizeDisabled:
      draft.hasInvalidLines ||
      draft.dateBeforeInvoice ||
      !draft.reason.trim() ||
      finalizeCreditNote.isPending,
  }
}

/** Who may edit the credit note: the member access and whether the open draft is editable by it. */
export function useCreditNoteAccess(creditNote: CreditNoteResponseDto | undefined) {
  const access = useAccess()
  const canManage = canManageCreditNotes(access)
  return { access, canManage, canEditDraft: creditNote?.status === 'DRAFT' && canManage }
}
