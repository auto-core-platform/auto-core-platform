import * as React from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { Access } from '@/access/access'
import type { Invoice } from '@/api/types'
import { useCreditNoteStockReturns, type CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { DocumentNotice } from '@/components/document/DocumentNotices'
import { PageCard } from '@/components/page/PageCard'
import { useRecordActions } from '@/components/page/page-actions'
import { Button } from '@/components/ui/button'
import { createCreditNoteStockReturnAction } from '@/features/actions/credit-note-row-actions'
import { canManageInventoryItems } from '@/features/inventory/inventory-management-permissions'
import {
  buildStockReturnPath,
  getStockReturnLines,
  getStockReturnProgress,
  type StockReturnLine,
  type StockReturnProgress,
} from '@/lib/credit-note-stock-return'
import { formatDate, formatQuantity } from '@/lib/format'

/** One credited stock item; `progress` is unknown until the server said what is back, so nothing is booked blind. */
type ReturnRow = { line: StockReturnLine; progress: StockReturnProgress | undefined }

const isOpen = ({ progress }: ReturnRow) => progress?.remaining !== '0'
const openQuantity = ({ line, progress }: ReturnRow) => progress?.remaining ?? line.quantity
const openText = (row: ReturnRow) => `${formatQuantity(openQuantity(row))} × ${row.line.description}`
const bookingPath = (row: ReturnRow, creditNoteId: string) =>
  buildStockReturnPath({ itemId: row.line.itemId, quantity: openQuantity(row) }, creditNoteId)

function BookLink({ row, creditNoteId }: { row: ReturnRow; creditNoteId: string }) {
  const { t } = useTranslation('finance')
  return (
    <Button variant="outline" size="sm" className="shrink-0 max-sm:min-h-11 pointer-coarse:min-h-11" asChild>
      <Link to={bookingPath(row, creditNoteId)}>{t('creditNotes.detail.stockReturn.action')}</Link>
    </Button>
  )
}

function ReturnItem({ row, link }: { row: ReturnRow; link: React.ReactNode }) {
  const { t } = useTranslation('finance')
  const { line, progress } = row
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
      {isOpen(row) ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="max-w-full break-words">{progress?.booked ? t('creditNotes.detail.stockReturn.open', { line: openText(row) }) : openText(row)}</span>
          {link}
        </div>
      ) : null}
    </li>
  )
}

const TITLES = {
  done: 'creditNotes.detail.stockReturn.doneTitle',
  book: 'creditNotes.detail.stockReturn.title',
  read: 'creditNotes.detail.stockReturn.readOnlyTitle',
} as const

function useReturnRows(creditNote: CreditNoteResponseDto, invoice: Invoice | undefined) {
  // After a billing error the goods stay with the customer.
  const lines = React.useMemo(
    () => (creditNote.status === 'FINALIZED' && !creditNote.billingError ? getStockReturnLines(creditNote, invoice) : []),
    [creditNote, invoice],
  )
  const { data, isError, isLoading, refetch } = useCreditNoteStockReturns(lines.length > 0 ? creditNote.id : '')
  const rows: ReturnRow[] = lines.map((line) => ({ line, progress: getStockReturnProgress(line, data) }))
  return { rows, open: rows.filter(isOpen), isError, isLoading, refetch }
}

/** The one item that is left is the next step of the page. With several the member picks one in the card. */
function useBookingStep(creditNote: CreditNoteResponseDto, path: string | null, isMain: boolean, name: string) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const context = React.useMemo(() => ({ navigate }), [navigate])
  const steps = React.useMemo(
    () => (path && isMain ? [{ place: 'main' as const, action: createCreditNoteStockReturnAction(t, path) }] : []),
    [t, path, isMain],
  )
  return useRecordActions('credit_note', { record: creditNote, context, steps, name })
}

function RetryButton({ onRetry }: { onRetry: () => unknown }) {
  const { t } = useTranslation('finance')
  return (
    <Button type="button" variant="outline" size="sm" className="max-sm:min-h-11 pointer-coarse:min-h-11" data-action-exempt="ui-state" onClick={() => void onRetry()}>
      {t('creditNotes.detail.stockReturn.retry')}
    </Button>
  )
}

/** What has to come back, in one line; when its state did not load, the second try instead of the booking. */
function returnNotice(t: TFunction<'finance'>, { title, open, failed, testId, action }: { title: string; open: ReturnRow[]; failed: boolean; testId?: string; action: React.ReactNode }): DocumentNotice | null {
  if (open.length === 0) return null
  return {
    id: 'stock-return',
    tone: failed ? 'warning' : 'info',
    content: (
      <div data-testid={testId}>
        <span className="font-medium">{title}</span> {open.length === 1 ? openText(open[0]) : null}
        {failed ? <span role="alert"> – {t('creditNotes.detail.stockReturn.loadError')}</span> : null}
      </div>
    ),
    action,
  }
}

/** Every credited item with what is back and what is open; `bookable` gives an open item its own button. */
function ReturnCard({ title, rows, creditNoteId, bookable }: { title: string; rows: ReturnRow[]; creditNoteId: string; bookable: boolean }) {
  return (
    <PageCard title={title} testId={TEST_ID}>
      <ul className="space-y-2">
        {rows.map((row) => (
          <ReturnItem key={row.line.itemId} row={row} link={bookable && row.progress ? <BookLink row={row} creditNoteId={creditNoteId} /> : null} />
        ))}
      </ul>
    </PageCard>
  )
}

function returnTitle(t: TFunction<'finance'>, open: readonly ReturnRow[], canBook: boolean): string {
  if (open.length === 0) return t(TITLES.done)
  return t(canBook ? TITLES.book : TITLES.read)
}

/** Several items stand in the card; the notice only counts them. */
function noticeTitle(t: TFunction<'finance'>, open: readonly ReturnRow[], canBook: boolean): string {
  if (open.length <= 1) return returnTitle(t, open, canBook)
  return t(canBook ? 'creditNotes.detail.stockReturn.titleCount' : 'creditNotes.detail.stockReturn.readOnlyCount', { count: open.length })
}

const TEST_ID = 'credit-note-stock-return-hint'

/** Whether the booking comes next, comes after another step, or that is not known yet: then it is offered nowhere. */
export type StockReturnTurn = 'next' | 'later' | 'unknown'

/**
 * Credited stock items of a finalized credit note are not booked back automatically. The notice asks for it; the card
 * lists the items as soon as there is more to say than the notice does. The booking is
 * the main button when it is its turn, and a button in the notice while another step comes first.
 */
export function useCreditNoteStockReturn(creditNote: CreditNoteResponseDto, invoice: Invoice | undefined, access: Access, turn: StockReturnTurn, name: string) {
  const { t } = useTranslation('finance')
  const { rows, open, isError, isLoading, refetch } = useReturnRows(creditNote, invoice)
  const canBook = canManageInventoryItems(access)
  const only = open.length === 1 ? open[0] : undefined
  const path = canBook && only?.progress ? bookingPath(only, creditNote.id) : null
  const actions = useBookingStep(creditNote, path, turn === 'next', name)
  if (rows.length === 0) return { actions, card: null, notice: null, hasLines: false, isLoading }

  const title = returnTitle(t, open, canBook)
  const hasCard = rows.length > 1 || Boolean(rows[0].progress?.booked)
  const card = hasCard ? <ReturnCard key="stock" title={title} rows={rows} creditNoteId={creditNote.id} bookable={canBook && !only} /> : null
  const next = only && path && turn === 'later' ? <BookLink row={only} creditNoteId={creditNote.id} /> : undefined
  const notice = returnNotice(t, { title: noticeTitle(t, open, canBook), open, failed: isError, testId: hasCard ? undefined : TEST_ID, action: isError ? <RetryButton onRetry={refetch} /> : next })
  return { actions, card, notice, hasLines: true, isLoading }
}
