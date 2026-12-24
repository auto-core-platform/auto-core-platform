import { useTranslation } from 'react-i18next'
import { Check, Loader2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatCurrency, formatDate } from '@/lib/format'
import type { BankBulkItem, BankBulkMatch, BankBulkResult } from '@/pages/finance/useBankBulkMatch'

const REASON_ID = 'bank-bulk-book-reason'

/** Payment on the left, invoice on the right; stacked on phones. */
function PairColumns({ item }: { item: BankBulkItem }) {
  const { t } = useTranslation('finance')
  return (
    <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 text-sm sm:grid-cols-2">
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{t('bankReconciliation.bulk.payment')}</p>
        <p className="break-words font-medium">
          {item.remitterName ??
            (item.isCredit ? t('bankReconciliation.unknownRemitter') : t('bankReconciliation.unknownPayee'))}
        </p>
        <p className="tabular-nums">
          {formatCurrency(Number(item.amount))} · {formatDate(item.bookingDate)}
        </p>
        {item.referenceText ? (
          <p className="break-words text-xs text-muted-foreground">{item.referenceText}</p>
        ) : null}
      </div>
      <div className="min-w-0">
        <p className="text-xs text-muted-foreground">{t('bankReconciliation.bulk.invoice')}</p>
        <p className="break-words font-medium">{item.match.invoiceNumber}</p>
        <p className="tabular-nums">{formatCurrency(Number(item.match.outstandingAmount))}</p>
        <p className="break-words text-xs text-muted-foreground">{item.match.customerName}</p>
      </div>
    </div>
  )
}

function ReviewList({ bulk }: { bulk: BankBulkMatch }) {
  const { t } = useTranslation('finance')
  return (
    <ul className="space-y-2">
      {bulk.reviewed.map((item) => (
        <li key={item.transactionId} className="flex items-start gap-1 rounded-md border border-border p-2">
          <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={bulk.selected.includes(item)}
              disabled={Boolean(bulk.busy)}
              aria-label={t('bankReconciliation.bulk.select', { number: item.match.invoiceNumber })}
              onChange={() => bulk.toggle(item.transactionId)}
            />
          </label>
          <PairColumns item={item} />
        </li>
      ))}
    </ul>
  )
}

function ResultState({ result }: { result: BankBulkResult }) {
  const { t } = useTranslation('finance')
  return (
    <div className="mt-2 text-sm font-medium" data-bulk-result={result.state}>
      {result.state === 'booked' ? <p>{t('bankReconciliation.bulk.booked')}</p> : null}
      {result.state === 'undone' ? <p>{t('bankReconciliation.bulk.undone')}</p> : null}
      {result.error ? <p className="text-destructive">{result.error}</p> : null}
    </div>
  )
}

function ResultList({ results }: { results: readonly BankBulkResult[] }) {
  const { t } = useTranslation('finance')
  return (
    <>
      <p role="status" className="text-sm font-medium tabular-nums">
        {t('bankReconciliation.bulk.resultSummary', {
          booked: results.filter((result) => result.state === 'booked').length,
          failed: results.filter((result) => result.state === 'failed').length,
        })}
      </p>
      <ul className="space-y-2">
        {results.map((result) => (
          <li key={result.item.transactionId} className="rounded-md border border-border p-3">
            <PairColumns item={result.item} />
            <ResultState result={result} />
          </li>
        ))}
      </ul>
    </>
  )
}

function UndoAllButton({ bulk }: { bulk: BankBulkMatch }) {
  const { t } = useTranslation('finance')
  const undoing = bulk.busy === 'undoing'
  return (
    <Button
      variant="outline"
      className="max-sm:min-h-11"
      data-action-id={ENTITY_ACTION_IDS.bankTransactionUndoBatch}
      disabled={Boolean(bulk.busy)}
      onClick={bulk.undoBatch}
    >
      {undoing ? (
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      ) : (
        <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />
      )}
      {undoing ? t('bankReconciliation.bulk.undoing') : t('bankReconciliation.bulk.undoAll')}
    </Button>
  )
}

function BookButton({ bulk }: { bulk: BankBulkMatch }) {
  const { t } = useTranslation('finance')
  const booking = bulk.busy === 'booking'
  const reason = bulk.selected.length === 0 ? t('bankReconciliation.bulk.noneSelected') : null
  return (
    <div className="flex flex-col items-stretch gap-1 sm:items-end">
      <Button
        className="max-sm:min-h-11"
        data-action-id={ENTITY_ACTION_IDS.bankTransactionBookMatches}
        disabled={booking || Boolean(reason)}
        aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
        onClick={bulk.book}
      >
        {booking ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Check className="mr-2 h-4 w-4" aria-hidden="true" />
        )}
        {booking
          ? t('bankReconciliation.bulk.booking')
          : t('bankReconciliation.bulk.book', { count: bulk.selected.length })}
      </Button>
      <DisabledReason id={REASON_ID} reason={reason} />
    </div>
  )
}

/** Overview before booking; afterwards the result of every row. */
export function BankBulkDialog({ bulk }: { bulk: BankBulkMatch }) {
  const { t } = useTranslation('finance')
  const { results } = bulk
  return (
    <Dialog open={bulk.open} onOpenChange={bulk.changeOpen}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {results ? t('bankReconciliation.bulk.resultTitle') : t('bankReconciliation.bulk.title')}
          </DialogTitle>
          <DialogDescription className="sr-only">{t('bankReconciliation.bulk.criteria')}</DialogDescription>
        </DialogHeader>
        {results ? <ResultList results={results} /> : <ReviewList bulk={bulk} />}
        <DialogFooter className="gap-2">
          <Button
            variant="ghost"
            className="max-sm:min-h-11"
            data-action-exempt="ui-state"
            disabled={Boolean(bulk.busy)}
            onClick={() => bulk.changeOpen(false)}
          >
            {t('bankReconciliation.bulk.close')}
          </Button>
          {results ? bulk.bookedCount > 0 ? <UndoAllButton bulk={bulk} /> : null : <BookButton bulk={bulk} />}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Stays on the page after the dialog is closed, so the batch can still be undone together. */
export function BankBatchNotice({ bulk }: { bulk: BankBulkMatch }) {
  const { t } = useTranslation('finance')
  if (bulk.bookedCount === 0 || bulk.open) return null
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-border p-3" data-testid="bank-batch-notice">
      <p className="text-sm font-medium">{t('bankReconciliation.bulk.batch', { count: bulk.bookedCount })}</p>
      <UndoAllButton bulk={bulk} />
      <Button variant="ghost" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={bulk.showResults}>
        {t('bankReconciliation.bulk.result')}
      </Button>
    </div>
  )
}
