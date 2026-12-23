import type * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useCreditNoteStockReturns } from '@/api/useCreditNotes'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { formatDate, formatQuantity } from '@/lib/format'
import {
  buildStockReturnPath,
  getStockReturnProgress,
  type StockReturnLine,
  type StockReturnProgress,
} from '@/lib/credit-note-stock-return'

/** Open part of one line, with the booking link for roles that may book it. */
function OpenReturn({
  line,
  progress,
  creditNoteId,
  canBook,
}: {
  line: StockReturnLine
  progress: StockReturnProgress | undefined
  creditNoteId: string
  canBook: boolean
}) {
  const { t } = useTranslation('finance')
  const open = progress?.remaining ?? line.quantity
  const openText = `${formatQuantity(open)} × ${line.description}`

  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span>{progress?.booked ? t('creditNotes.detail.stockReturn.open', { line: openText }) : openText}</span>
      {canBook && progress && (
        <Button variant="outline" size="sm" className="min-h-11" asChild>
          <Link to={buildStockReturnPath({ itemId: line.itemId, quantity: open }, creditNoteId)}>
            {t('creditNotes.detail.stockReturn.action')}
          </Link>
        </Button>
      )}
    </div>
  )
}

function StockReturnRow(props: React.ComponentProps<typeof OpenReturn>) {
  const { t } = useTranslation('finance')
  const { line, progress } = props

  return (
    <li className="space-y-1">
      {progress?.booked ? (
        <p>
          {t('creditNotes.detail.stockReturn.booked', {
            quantity: formatQuantity(progress.booked),
            item: line.description,
            date: formatDate(progress.lastBookedAt),
          })}
        </p>
      ) : null}
      {progress?.remaining === '0' ? null : <OpenReturn {...props} />}
    </li>
  )
}

/** Notice on a finalized credit note: credited stock items are not rebooked automatically; shows what is back. */
export function CreditNoteStockReturnHint({
  creditNoteId,
  lines,
  canBook,
}: {
  creditNoteId: string
  lines: StockReturnLine[]
  canBook: boolean
}) {
  const { t } = useTranslation('finance')
  const { data, isError, refetch } = useCreditNoteStockReturns(lines.length > 0 ? creditNoteId : '')
  if (lines.length === 0) return null

  const progress = lines.map((line) => getStockReturnProgress(line, data))
  const done = progress.every((entry) => entry?.remaining === '0')
  const openTitle = canBook ? ('creditNotes.detail.stockReturn.title' as const) : ('creditNotes.detail.stockReturn.readOnlyTitle' as const)
  const title = done ? ('creditNotes.detail.stockReturn.doneTitle' as const) : openTitle

  return (
    <Alert data-testid="credit-note-stock-return-hint">
      <AlertTitle as="h3">{t(title)}</AlertTitle>
      <ul className="mt-2 space-y-2">
        {lines.map((line, index) => (
          <StockReturnRow
            key={line.itemId}
            line={line}
            progress={progress[index]}
            creditNoteId={creditNoteId}
            canBook={canBook}
          />
        ))}
      </ul>
      {isError ? (
        <div className="mt-2 flex flex-wrap items-center gap-2" role="alert">
          <span>{t('creditNotes.detail.stockReturn.loadError')}</span>
          <Button variant="outline" size="sm" className="min-h-11" data-action-exempt="ui-state" onClick={() => void refetch()}>
            {t('creditNotes.detail.stockReturn.retry')}
          </Button>
        </div>
      ) : null}
    </Alert>
  )
}
