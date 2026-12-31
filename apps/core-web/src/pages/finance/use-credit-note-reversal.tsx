import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  downloadCreditNoteReversalPdf,
  useCreditNoteReversalState,
  useReverseCreditNote,
  type CreditNoteResponseDto,
  type CreditNoteReversalStateDto,
} from '@/api/useCreditNotes'
import { PageCard } from '@/components/page/PageCard'
import { useRecordActions, type PageAction, type PageStep } from '@/components/page/page-actions'
import { InfoHint } from '@/components/ui/info-hint'
import { useStableRun } from '@/features/actions/use-stable-run'
import {
  createCreditNoteReversalPdfAction,
  createCreditNoteReverseAction,
  type CreditNoteReversalContext,
} from '@/features/actions/credit-note-reversal-actions'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnlyLocalized } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

/** The facts to read before reversing: money already paid out, an earlier month, stock, deliveries to bill again. */
function useReversalWarnings(state: CreditNoteReversalStateDto | undefined, hasStockLines: boolean, billingError: boolean) {
  const { t } = useTranslation('finance')
  return React.useMemo(() => {
    const paidOut = Number(state?.paidOutAmount ?? 0)
    return [
      ...(paidOut > 0 ? [t('creditNotes.reversal.paidOutWarning', { amount: formatCurrency(paidOut) })] : []),
      ...(state?.earlierMonth ? [t('creditNotes.reversal.earlierMonth')] : []),
      ...(hasStockLines ? [t('creditNotes.reversal.stockWarning')] : []),
      ...(billingError ? [t('creditNotes.reversal.deliveriesWarning')] : []),
    ]
  }, [state, hasStockLines, billingError, t])
}

function useReversalContext(creditNote: CreditNoteResponseDto, state: CreditNoteReversalStateDto | undefined) {
  const { t } = useTranslation('finance')
  const reverse = useReverseCreditNote()
  const onReverse = useStableRun(async () => {
    const paidOut = state?.paidOutAmount
    try {
      await reverse.mutateAsync({
        id: creditNote.id,
        payload: {
          expectedVersion: creditNote.version,
          ...(paidOut && Number(paidOut) > 0 ? { confirmedPayoutAmount: paidOut } : {}),
        },
      })
      toast.success(t('creditNotes.reversal.toast.done'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.reversal.toast.failed')))
    }
  })
  const onDownload = useStableRun(async () => {
    try {
      const blob = await downloadCreditNoteReversalPdf(creditNote.id)
      triggerBlobDownload(blob, `${creditNote.reversalNumber ?? creditNote.id}.pdf`)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('creditNotes.detail.toast.pdfFailed')))
    }
  })
  const context = React.useMemo<CreditNoteReversalContext>(() => ({ onReverse, onDownload }), [onReverse, onDownload])
  return { context, pending: reverse.isPending }
}

const blockedText = (t: TFunction<'finance'>, code: NonNullable<CreditNoteReversalStateDto['blockedCode']>) =>
  getErrorMessage({ data: { code } }, t('creditNotes.reversal.toast.failed'))

/** Who reverses it, or why nobody can. Members with the right read both at the step in "⋯", and the consequences in its question. */
function useReversalNote(creditNote: CreditNoteResponseDto, state: CreditNoteReversalStateDto | undefined) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  if (creditNote.status !== 'FINALIZED' || !state || can(access, 'credit_note.void')) return null
  if (state.blockedCode) return <p data-testid="credit-note-reversal-blocked">{blockedText(t, state.blockedCode)}</p>
  return <p>{t('creditNotes.reversal.readOnly')}</p>
}

/** The counter document of a reversed credit note; its PDF stands with the documents. */
function ReversedCard({ creditNote }: { creditNote: CreditNoteResponseDto }) {
  const { t } = useTranslation('finance')
  return (
    <PageCard
      title={t('creditNotes.reversal.title')}
      testId="credit-note-reversed"
      action={
        <InfoHint label={t('creditNotes.reversal.handOverLabel')} data-testid="credit-note-reversal-handover">
          {t('creditNotes.reversal.handOver')}
        </InfoHint>
      }
    >
      <p>
        {t('creditNotes.reversal.doneTitle', {
          number: creditNote.reversalNumber,
          date: formatIsoDateOnlyLocalized(creditNote.reversalDate ?? ''),
        })}
      </p>
    </PageCard>
  )
}

/**
 * AUT-2954: the way back from a credit note issued by mistake. An issued note offers "Gutschrift stornieren" (or says
 * why not); a reversed one names its counter document. `hasStockLines`: a booking back into stock is not undone.
 */
export function useCreditNoteReversal(creditNote: CreditNoteResponseDto, hasStockLines: boolean, name: string): { actions: PageAction[]; card: React.ReactNode } {
  const { t } = useTranslation('finance')
  const issued = creditNote.status === 'FINALIZED'
  const reversed = creditNote.status === 'REVERSED'
  const { data: state } = useCreditNoteReversalState(creditNote.id, issued)
  const warnings = useReversalWarnings(state, hasStockLines, creditNote.billingError === true)
  const { context, pending } = useReversalContext(creditNote, state)
  const steps = React.useMemo<PageStep<{ id: string }, CreditNoteReversalContext>[]>(() => {
    if (reversed) return [{ place: 'documents', action: createCreditNoteReversalPdfAction(t, true) }]
    if (!issued || !state) return []
    const reason = state.blockedCode ? blockedText(t, state.blockedCode) : null
    const reverse = createCreditNoteReverseAction(t, { eligible: !state.blockedCode, warnings })
    return [{ place: 'more', action: { ...reverse, whenUnavailable: 'disable' }, reason, loading: pending }]
  }, [t, issued, reversed, state, warnings, pending])
  const actions = useRecordActions('credit_note', { record: creditNote, context, steps, name })
  const note = useReversalNote(creditNote, state)
  if (reversed) return { actions, card: <ReversedCard key="reversal" creditNote={creditNote} /> }
  const card = note ? <PageCard key="reversal" title={t('creditNotes.reversal.title')} testId="credit-note-reversal">{note}</PageCard> : null
  return { actions, card }
}
