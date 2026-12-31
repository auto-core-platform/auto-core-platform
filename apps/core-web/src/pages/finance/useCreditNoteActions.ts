import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionDialogParam } from '@/features/actions/use-action-dialog-param'
import { useRef, type RefObject } from 'react'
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
import { isUnclearAnswer } from '@/lib/unclear-answer'
import { runAfterSave } from '@/components/document-save/runAfterSave'
import type { CreditNoteDraft } from './useCreditNoteDraft'
import { holdsForInvalidDate } from '@/components/ui/date-guard'

/** The lines of a billing error cannot be corrected by hand: the rest of the invoice changed, so the draft has to be made again. */
function invalidLinesText(billingError: boolean, t: TFunction<'finance'>): string {
  const fallback = t('creditNotes.detail.toast.fixQuantities')
  return billingError ? getErrorMessage({ data: { code: 'CREDIT_NOTE_BILLING_ERROR_NOT_FULL' } }, fallback) : fallback
}

/** Message for the first reason that blocks finalizing the draft; null when it may go ahead. */
function finalizeBlocker(draft: CreditNoteDraft, billingError: boolean, t: TFunction<'finance'>): string | null {
  if (!draft.reason.trim()) return t('creditNotes.detail.toast.reasonRequired')
  if (draft.dateBeforeInvoice) return t('creditNotes.detail.toast.fixDate')
  if (draft.hasInvalidLines) return invalidLinesText(billingError, t)
  return null
}

/** A finalize request without a clear answer: the note may already be issued under this key. */
type UnclearFinalize = { content: string; payload: { expectedVersion: number; idempotencyKey: string } }

const draftContent = ({ date, reason, lines }: CreditNoteDraft) => JSON.stringify({ date, reason, lines })

/** The unanswered request while the draft is still what it sent. After an edit it is dropped: the new draft is saved and gets its own key. */
function takeUnclear(unclear: RefObject<UnclearFinalize | null>, content: string, version: number): UnclearFinalize | null {
  const kept = unclear.current
  const isUnchanged = kept?.content === content && kept.payload.expectedVersion === version
  if (!isUnchanged) unclear.current = null
  return unclear.current
}

/** Saves the draft and issues it. After an unclear answer the same request is sent again, so the note is never issued twice. */
function useFinalizeDraft(creditNoteId: string | undefined, draft: CreditNoteDraft, onDone: () => void) {
  const { t } = useTranslation('finance')
  const finalizeCreditNote = useFinalizeCreditNote()
  const unclear = useRef<UnclearFinalize | null>(null)

  const send = async (id: string, request: UnclearFinalize) => {
    const wasUnclear = unclear.current !== null
    try {
      await finalizeCreditNote.mutateAsync({ id, payload: request.payload })
      unclear.current = null
      toast.success(t('creditNotes.detail.toast.finalized'))
      onDone()
    } catch (error: unknown) {
      unclear.current = isUnclearAnswer(error, wasUnclear, 'CREDIT_NOTE_CONCURRENT') ? request : null
      toast.error(getErrorMessage(error, t('creditNotes.detail.toast.finalizeFailed')))
    }
  }

  const saveAndSend = async (id: string, content: string) => {
    let expectedVersion: number
    try {
      expectedVersion = await draft.saveDraft(
        { date: draft.date, reason: draft.reason, lines: draft.lines, version: draft.version },
        new AbortController().signal,
      )
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.detail.toast.finalizeFailed')))
      return
    }
    await send(id, { content, payload: { expectedVersion, idempotencyKey: generateId() } })
  }

  const run = async () => {
    if (!creditNoteId) return
    const content = draftContent(draft)
    const kept = takeUnclear(unclear, content, draft.version)
    if (kept) {
      await send(creditNoteId, kept)
      return
    }
    // Save first: an autosave that is waiting or running is flushed, never dropped (AUT-2641).
    await runAfterSave(draft.flush, () => saveAndSend(creditNoteId, content), t('creditNotes.detail.toast.resolveAutosave'))
  }

  return { run, isPending: finalizeCreditNote.isPending }
}

/** Finalize and void of a credit note draft, with their confirmation dialog state. */
export function useCreditNoteActions(creditNote: CreditNoteResponseDto | undefined, draft: CreditNoteDraft) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const voidCreditNote = useVoidCreditNote()
  const { open: finalizeOpen, onOpenChange: setFinalizeOpen } = useActionDialogParam(ENTITY_ACTION_IDS.creditNoteFinalize)

  const finalize = useFinalizeDraft(creditNote?.id, draft, () => setFinalizeOpen(false))
  const blocker = finalizeBlocker(draft, creditNote?.billingError === true, t)

  /** One finalize at a time: a second confirm while the first still saves must not start another. */
  const finalizing = useRef(false)

  const handleFinalize = async () => {
    if (!creditNote || finalizing.current || holdsForInvalidDate()) return

    if (blocker) {
      toast.error(blocker)
      return
    }

    finalizing.current = true
    try {
      await finalize.run()
    } finally {
      finalizing.current = false
    }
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
    /** Why the draft cannot be finalized yet. */
    finalizeBlocker: blocker,
    isFinalizing: finalize.isPending,
  }
}

/** Who may edit the credit note: the member access and whether the open draft is editable by it. */
export function useCreditNoteAccess(creditNote: CreditNoteResponseDto | undefined) {
  const access = useAccess()
  const canManage = canManageCreditNotes(access)
  return { access, canManage, canEditDraft: creditNote?.status === 'DRAFT' && canManage }
}
