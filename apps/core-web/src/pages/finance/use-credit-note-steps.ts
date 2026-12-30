import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Access } from '@/access/access'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import {
  createCreditNoteDraftActions,
  createCreditNotePrintAction,
  creditNoteToActionRecord,
  type CreditNoteRowActionContext,
} from '@/features/actions/credit-note-row-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { usePdfDownload } from '@/hooks/usePdfDownload'
import { canManageCreditNotes } from '@/lib/credit-note-quantity'
import type { useCreditNoteActions } from './useCreditNoteActions'

const NO_STEPS: PageStep<never, never>[] = []

export const isIssued = ({ status }: Pick<CreditNoteResponseDto, 'status'>) => status === 'FINALIZED' || status === 'REVERSED'

export const hasPdfFailed = ({ pdfGeneratedAt, pdfGenerationError }: CreditNoteResponseDto) => !pdfGeneratedAt && Boolean(pdfGenerationError)

/** Finalize and void of a draft. Finalizing saves waiting input itself, so the button never waits for the autosave. */
export function useCreditNoteDraftSteps(creditNote: CreditNoteResponseDto, actions: ReturnType<typeof useCreditNoteActions>, name: string): PageAction[] {
  const { t } = useTranslation('finance')
  const { finalizeBlocker, isFinalizing, setFinalizeOpen } = actions
  const openFinalize = useStableRun(() => setFinalizeOpen(true))
  const onVoid = useStableRun(actions.handleVoid)
  const context = useMemo(() => ({ openFinalize, onVoid }), [openFinalize, onVoid])
  const steps = useMemo(() => {
    const { finalize, voidDraft } = createCreditNoteDraftActions(t)
    return [
      { place: 'main' as const, action: finalize, reason: finalizeBlocker, loading: isFinalizing },
      { place: 'more' as const, action: voidDraft },
    ]
  }, [t, finalizeBlocker, isFinalizing])
  return useRecordActions('credit_note', { record: creditNote, context, steps, name })
}

/** Without the right to create the PDF a member can only fetch one that exists. */
function missingPdfReason(t: TFunction<'finance'>, creditNote: CreditNoteResponseDto, access: Access): string | null {
  if (creditNote.pdfGeneratedAt || canManageCreditNotes(access)) return null
  return t(hasPdfFailed(creditNote) ? 'creditNotes.detail.pdfFailedReadOnlyHint' : 'creditNotes.detail.pdfNotGeneratedHint')
}

/** The PDF of an issued credit note: the main button, unless goods or the vehicle have to come back first. */
export function useCreditNotePrintStep(creditNote: CreditNoteResponseDto, access: Access, isMain: boolean, name: string): PageAction[] {
  const { t } = useTranslation('finance')
  const { download, isLoading } = usePdfDownload()
  const record = useMemo(() => creditNoteToActionRecord(creditNote, access), [creditNote, access])
  const context = useMemo<CreditNoteRowActionContext>(() => ({ t, generateAndDownload: download }), [t, download])
  const reason = missingPdfReason(t, creditNote, access)
  const issued = isIssued(creditNote)
  const steps = useMemo(() => {
    if (!issued) return NO_STEPS as PageStep<typeof record, CreditNoteRowActionContext>[]
    const print = createCreditNotePrintAction(t)
    const label = isLoading ? t('shared.generating') : print.label
    return [{ place: isMain ? 'main' as const : 'documents' as const, action: { ...print, label, whenUnavailable: 'disable' as const }, reason, loading: isLoading }]
  }, [t, issued, isMain, isLoading, reason])
  return useRecordActions('credit_note', { record, context, steps, name })
}
