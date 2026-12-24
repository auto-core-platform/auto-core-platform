import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import { can } from '@/access/access'
import {
  downloadCreditNoteReversalPdf,
  useCreditNoteReversalState,
  useReverseCreditNote,
  type CreditNoteResponseDto,
  type CreditNoteReversalStateDto,
} from '@/api/useCreditNotes'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { InfoHint } from '@/components/ui/info-hint'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createCreditNoteReversalPdfAction,
  createCreditNoteReverseAction,
  type CreditNoteReversalContext,
} from '@/features/actions/credit-note-reversal-actions'
import { triggerBlobDownload } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { formatIsoDateOnlyLocalized } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

type Props = {
  creditNote: CreditNoteResponseDto
  /** Credited stock items: a booking back into stock is not undone by the reversal. */
  hasStockLines: boolean
  access: Access
}

/** The facts to read before reversing: money already paid out, an earlier month, stock. */
function useReversalWarnings(state: CreditNoteReversalStateDto | undefined, hasStockLines: boolean) {
  const { t } = useTranslation('finance')
  return React.useMemo(() => {
    const paidOut = Number(state?.paidOutAmount ?? 0)
    return [
      ...(paidOut > 0 ? [t('creditNotes.reversal.paidOutWarning', { amount: formatCurrency(paidOut) })] : []),
      ...(state?.earlierMonth ? [t('creditNotes.reversal.earlierMonth')] : []),
      ...(hasStockLines ? [t('creditNotes.reversal.stockWarning')] : []),
    ]
  }, [state, hasStockLines, t])
}

function useReversalContext(creditNote: CreditNoteResponseDto, state: CreditNoteReversalStateDto | undefined) {
  const { t } = useTranslation('finance')
  const reverse = useReverseCreditNote()
  const runContext: CreditNoteReversalContext = {
    onReverse: async () => {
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
    },
    onDownload: async () => {
      try {
        const blob = await downloadCreditNoteReversalPdf(creditNote.id)
        triggerBlobDownload(blob, `${creditNote.reversalNumber ?? creditNote.id}.pdf`)
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('creditNotes.detail.toast.pdfFailed')))
      }
    },
  }
  return { runContext, pending: reverse.isPending }
}

type ActionProps<Action> = {
  creditNote: CreditNoteResponseDto
  access: Access
  action: Action
  runContext: CreditNoteReversalContext
}

/** The counter document of a reversed credit note: number, date, hand-over hint and PDF. */
function ReversedDocument({ creditNote, access, action, runContext }: ActionProps<ReturnType<typeof createCreditNoteReversalPdfAction>>) {
  const { t } = useTranslation('finance')
  return (
    <Alert data-testid="credit-note-reversed">
      <div className="flex items-center gap-2">
        <AlertTitle as="h3">
          {t('creditNotes.reversal.doneTitle', {
            number: creditNote.reversalNumber,
            date: formatIsoDateOnlyLocalized(creditNote.reversalDate ?? ''),
          })}
        </AlertTitle>
        <InfoHint label={t('creditNotes.reversal.handOverLabel')} data-testid="credit-note-reversal-handover">
          {t('creditNotes.reversal.handOver')}
        </InfoHint>
      </div>
      <div className="mt-2">
        <RegistryActionButton
          action={action}
          record={creditNote}
          access={access}
          runContext={runContext}
          variant="outline"
          className="min-h-11"
        />
      </div>
    </Alert>
  )
}

type OfferProps = ActionProps<ReturnType<typeof createCreditNoteReverseAction>> & {
  blockedCode: CreditNoteReversalStateDto['blockedCode']
  warnings: string[]
  pending: boolean
}

/** An issued credit note: the button with its warnings, or why it is not offered. */
function ReversalOffer({ creditNote, access, action, runContext, blockedCode, warnings, pending }: OfferProps) {
  const { t } = useTranslation('finance')
  const canReverse = can(access, 'credit_note.void')
  return (
    <Alert data-testid="credit-note-reversal">
      <AlertTitle as="h3">{t('creditNotes.reversal.title')}</AlertTitle>
      {blockedCode ? (
        <p className="mt-2 text-sm" data-testid="credit-note-reversal-blocked">
          {getErrorMessage({ data: { code: blockedCode } }, t('creditNotes.reversal.toast.failed'))}
        </p>
      ) : (
        <>
          <p className="mt-2 text-sm">
            {t(canReverse ? 'creditNotes.detail.finalizedHint' : 'creditNotes.reversal.readOnly')}
          </p>
          {canReverse ? (
            <>
              {warnings.map((warning) => (
                <p key={warning} className="mt-2 text-sm font-medium" data-testid="credit-note-reversal-warning">
                  {warning}
                </p>
              ))}
              <div className="mt-2">
                <RegistryActionButton
                  action={action}
                  record={creditNote}
                  access={access}
                  runContext={runContext}
                  variant="outline"
                  className="min-h-11"
                  loading={pending}
                />
              </div>
            </>
          ) : null}
        </>
      )}
    </Alert>
  )
}

/**
 * AUT-2954: the way back from a credit note issued by mistake. An issued note offers
 * "Gutschrift stornieren" (or says why not); a reversed one names its counter document.
 */
export function CreditNoteReversalCard({ creditNote, hasStockLines, access }: Props) {
  const { t } = useTranslation('finance')
  const issued = creditNote.status === 'FINALIZED'
  const reversed = creditNote.status === 'REVERSED'
  const { data: state } = useCreditNoteReversalState(creditNote.id, issued)
  const warnings = useReversalWarnings(state, hasStockLines)
  const eligible = issued && state !== undefined && !state.blockedCode
  const reverseAction = React.useMemo(
    () => createCreditNoteReverseAction(t, { eligible, warnings }),
    [t, eligible, warnings],
  )
  const pdfAction = React.useMemo(() => createCreditNoteReversalPdfAction(t, reversed), [t, reversed])
  const { runContext, pending } = useReversalContext(creditNote, state)
  usePublishCurrentRecordActions(
    'credit_note', creditNote, reversed ? [pdfAction] : [reverseAction], runContext, access,
    creditNote.creditNumber ?? creditNote.id,
  )

  if (reversed) {
    return <ReversedDocument creditNote={creditNote} access={access} action={pdfAction} runContext={runContext} />
  }
  if (!issued || !state) return null
  return (
    <ReversalOffer
      creditNote={creditNote}
      access={access}
      action={reverseAction}
      runContext={runContext}
      blockedCode={state.blockedCode}
      warnings={warnings}
      pending={pending}
    />
  )
}
