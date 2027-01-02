import { useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, EyeOff, Landmark, Layers, Loader2, Undo2, Gift, Wallet } from 'lucide-react'
import {
  isOpenBankTransaction,
  isPartiallyAllocated,
  type BankMatchQuality,
  type BankRecordedTransfer,
  type BankReferencedInvoice,
  type BankLegacyOpenItem,
  type BankSuggestion,
  type BankTransactionAllocation,
  type BankTransactionItem,
  type BankTransactionStatus,
} from '@/api/useBankReconciliation'
import { shortIban } from './BankImportStatus'
import { BankInvoiceFacts, BankInvoiceLink } from './bank-invoice-facts'
import { StatusBadge } from '@/components/status/StatusBadge'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { guardDateSave } from '@/components/ui/date-guard'
import { ReversalDateField } from '@/components/finance/reversal-date-field'
import { chosenReversalDate } from '@/components/finance/reversal-date'
import { todayInputValue } from '@/lib/date-utils'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyContent, EmptyDescription, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import type { BankManualMatch } from '@/pages/finance/useBankManualMatch'
import { LegacyOpenItemsNotice } from '@/components/finance/bank-legacy-open-items'
import { ReferencedInvoicesNotice } from './bank-referenced-invoices'
import { RecordedTransfersSuggestion } from './bank-recorded-transfers'
import type { BankSuggestionChecks } from '@/pages/finance/useBankSuggestionChecks'
import { BankReturnDebitPanel, ReturnDebitBadge } from './bank-return-debit-panel'
import type { BankReturnDebitState } from '@/pages/finance/useBankReturnDebit'
import { BankAllocationList } from './bank-allocation-list'
import { ForeignCurrencyNotice } from './bank-foreign-currency'
import { MatchQualityIcon } from './bank-match-quality'
import { ManualMatchSection } from './bank-manual-match'
import { BankWriteOffChoiceSection } from './bank-write-off-choice'
import type { BankWriteOffChoice } from '@/pages/finance/useBankWriteOffChoice'
import { IgnoredDetailInfo, IgnoredRowSummary } from './bank-ignored-info'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { formatCurrency, formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'
import { centsToAmount, findNamedDifference } from './bank-suggestion-combination'
import {
  assessBankSuggestion,
  findOtherInvoiceNumber,
  type BankSuggestionConfidence,
} from './bank-suggestion-confidence'

const EMPTY_KEYS_BY_STATUS = {
  UNMATCHED: {
    title: 'finance:bankReconciliation.emptyTitle',
    description: 'finance:bankReconciliation.emptyDescription',
  },
  MATCHED: {
    title: 'finance:bankReconciliation.emptyMatchedTitle',
    description: 'finance:bankReconciliation.emptyMatchedDescription',
  },
  IGNORED: {
    title: 'finance:bankReconciliation.emptyIgnoredTitle',
    description: 'finance:bankReconciliation.emptyIgnoredDescription',
  },
} as const satisfies Record<BankTransactionStatus, { title: string; description: string }>

function EmptyTransactionList({
  statusFilter,
  hasFilters,
  onUploadClick,
}: {
  statusFilter: BankTransactionStatus
  hasFilters: boolean
  onUploadClick: () => void
}) {
  const { t } = useTranslation(['finance'])
  const emptyKeys = EMPTY_KEYS_BY_STATUS[statusFilter]

  if (hasFilters) {
    return (
      <Empty tabIndex={-1} data-empty-list className="focus-visible:outline-none">
        <EmptyTitle>{t('finance:bankReconciliation.filter.noResultsTitle')}</EmptyTitle>
        <EmptyDescription>{t('finance:bankReconciliation.filter.noResultsDescription')}</EmptyDescription>
      </Empty>
    )
  }

  return (
    <Empty tabIndex={-1} data-empty-list className="focus-visible:outline-none">
      <EmptyTitle>{t(emptyKeys.title)}</EmptyTitle>
      <EmptyDescription>{t(emptyKeys.description)}</EmptyDescription>
      {statusFilter === 'UNMATCHED' ? (
        <EmptyContent>
          <Button
            variant="outline"
            className="max-sm:min-h-11"
            data-action-id={ENTITY_ACTION_IDS.bankStatementUpload}
            onClick={onUploadClick}
          >
            {t('finance:bankReconciliation.uploadStatement')}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  )
}

function TransactionRow({
  tx,
  isSelected,
  onSelect,
  showAccount,
  quality,
}: {
  tx: BankTransactionItem
  isSelected: boolean
  onSelect: (id: string) => void
  showAccount: boolean
  quality: BankMatchQuality | undefined
}) {
  const { t } = useTranslation(['finance'])
  return (
    <button
      type="button"
      role="option"
      aria-selected={isSelected}
      data-row-id={tx.id}
      onClick={() => onSelect(tx.id)}
      className={cn(
        'w-full rounded-md border p-3 text-left transition-colors duration-150 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
        isSelected
          ? 'border-foreground bg-muted/60'
          : 'border-border bg-card hover:bg-muted/40',
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <MatchQualityIcon quality={quality} />
          <span className="truncate font-medium text-foreground">
            {tx.remitter_name ??
              (tx.is_credit
                ? t('finance:bankReconciliation.unknownRemitter')
                : t('finance:bankReconciliation.unknownPayee'))}
          </span>
        </span>
        <span className="shrink-0 font-medium tabular-nums text-foreground">
          {formatSignedAmount(tx)}
        </span>
      </div>
      {tx.is_return_debit ? (
        <div className="mt-1">
          <ReturnDebitBadge />
        </div>
      ) : null}
      <PartialSummary tx={tx} className="mt-1 text-xs" />
      <IgnoredRowSummary tx={tx} />
      <div className="mt-1 flex items-start justify-between gap-2 text-xs text-muted-foreground">
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <CollectiveHint count={tx.collective_count} />
          {tx.reference_text ? (
            <span className="max-w-full truncate">{tx.reference_text}</span>
          ) : null}
          {showAccount ? (
            <span className="shrink-0" data-testid="bank-row-account">
              {shortIban(tx.receiving_iban)}
            </span>
          ) : null}
        </div>
        <span className="shrink-0">{formatDate(tx.booking_date)}</span>
      </div>
    </button>
  )
}

/**
 * When an action removes the focused row, the browser drops focus to <body>.
 * Hand focus to the newly selected row (or the empty state) in that case only.
 */
function useRestoreRowFocus(selectedTxId: string | null, transactions: readonly BankTransactionItem[]) {
  const lastFocusedRow = useRef<Element | null>(null)

  useEffect(() => {
    const onFocusIn = (event: FocusEvent) => {
      const row = event.target instanceof Element ? event.target.closest('[data-row-id]') : null
      if (row) lastFocusedRow.current = row
    }
    document.addEventListener('focusin', onFocusIn)
    return () => document.removeEventListener('focusin', onFocusIn)
  }, [])

  useEffect(() => {
    const row = lastFocusedRow.current
    if (!row || row.isConnected) return
    const active = document.activeElement
    if (active && active !== document.body) return
    const target =
      transactions.length === 0
        ? document.querySelector<HTMLElement>('[data-empty-list]')
        : Array.from(document.querySelectorAll<HTMLElement>('[data-row-id]')).find(
            (el) => el.dataset.rowId === selectedTxId,
          )
    target?.focus()
  }, [selectedTxId, transactions])
}

function TransactionListLoading() {
  return (
    <div className="space-y-2" aria-busy="true">
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-20 w-full" />
    </div>
  )
}

function TransactionListError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation(['finance', 'common'])
  return (
    <Card>
      <CardContent className="flex flex-col items-start gap-3 p-4">
        <p className="text-sm text-destructive">{t('finance:bankReconciliation.loadFailed')}</p>
        <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={onRetry}>
          {t('common:actions.retry')}
        </Button>
      </CardContent>
    </Card>
  )
}

function TransactionListRows({
  transactions,
  selectedTxId,
  onSelect,
  hasNextPage,
  isFetchingNextPage,
  onLoadMore,
  showAccount,
  qualities,
}: {
  transactions: readonly BankTransactionItem[]
  qualities: ReadonlyMap<string, BankMatchQuality>
  selectedTxId: string | null
  onSelect: (id: string) => void
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadMore: () => void
  showAccount: boolean
}) {
  const { t } = useTranslation(['finance'])
  return (
    <div className="space-y-2">
      <div
        role="listbox"
        aria-label={t('finance:bankReconciliation.aria.transactionsList')}
        className="space-y-2"
      >
        {transactions.map((tx) => (
          <TransactionRow
            key={tx.id}
            tx={tx}
            isSelected={tx.id === selectedTxId}
            onSelect={onSelect}
            showAccount={showAccount}
            quality={qualities.get(tx.id)}
          />
        ))}
      </div>
      {hasNextPage ? (
        <Button
          variant="outline"
          size="sm"
          className="w-full max-sm:min-h-11"
          disabled={isFetchingNextPage}
          onClick={onLoadMore}
        >
          {isFetchingNextPage ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {t('finance:bankReconciliation.loadMore')}
        </Button>
      ) : null}
    </div>
  )
}

export function TransactionListPane({
  isLoading,
  isError,
  onRetry,
  statusFilter,
  hasFilters,
  onUploadClick,
  ...rows
}: {
  transactions: readonly BankTransactionItem[]
  qualities: ReadonlyMap<string, BankMatchQuality>
  statusFilter: BankTransactionStatus
  hasFilters: boolean
  isLoading: boolean
  isError: boolean
  onRetry: () => void
  selectedTxId: string | null
  onSelect: (id: string) => void
  hasNextPage: boolean
  isFetchingNextPage: boolean
  onLoadMore: () => void
  onUploadClick: () => void
  /** More than one receiving account: each row names its account. */
  showAccount: boolean
}) {
  useRestoreRowFocus(rows.selectedTxId, rows.transactions)

  if (isLoading) return <TransactionListLoading />
  if (isError) return <TransactionListError onRetry={onRetry} />
  if (rows.transactions.length === 0) {
    return <EmptyTransactionList statusFilter={statusFilter} hasFilters={hasFilters} onUploadClick={onUploadClick} />
  }
  return <TransactionListRows {...rows} />
}

function formatReasonValue(code: string, value: string): string {
  if (code === 'AMOUNT_EXACT' || code === 'SKONTO_AMOUNT' || code === 'PAYMENT_ALREADY_RECORDED') {
    const numeric = Number(value)
    if (Number.isFinite(numeric)) {
      return formatCurrency(numeric)
    }
  }
  return value
}

function PartialSummary({ tx, className }: { tx: BankTransactionItem; className?: string }) {
  const { t } = useTranslation('finance')
  if (!isPartiallyAllocated(tx)) return null
  return (
    <p className={cn('font-medium tabular-nums text-foreground', className)} data-partial-summary>
      {t('bankReconciliation.partialSummary', {
        allocated: formatCurrency(Number(tx.allocated_amount), tx.currency),
        remaining: formatCurrency(Number(tx.unallocated_amount), tx.currency),
      })}
    </p>
  )
}

function ConfidenceBadge({ confidence }: { confidence: BankSuggestionConfidence }) {
  const { t } = useTranslation('finance')
  if (confidence === 'SURE') return <Badge variant="default">{t('bankReconciliation.topSuggestionBadge')}</Badge>
  return (
    <Badge variant={confidence === 'CHECK' ? 'secondary' : 'outline'}>
      {t(`bankReconciliation.confidence.${confidence === 'CHECK' ? 'check' : 'weak'}`)}
    </Badge>
  )
}

function SuggestionCheck({
  invoiceNumber,
  index,
  checked,
  onToggle,
}: {
  invoiceNumber: string
  index: number
  checked: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation('finance')
  return (
    <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        data-suggestion-check={index}
        className="h-4 w-4"
        checked={checked}
        aria-label={t('bankReconciliation.selection.check', { number: invoiceNumber })}
        onChange={onToggle}
      />
    </label>
  )
}

function SuggestionCard({
  suggestion,
  referenceText,
  index,
  isSelected,
  isChecked,
  isCombined,
  isBill,
  onSelect,
  onToggle,
}: {
  isBill: boolean
  suggestion: BankSuggestion
  referenceText: string | null | undefined
  index: number
  isSelected: boolean
  isChecked: boolean
  isCombined: boolean
  onSelect: () => void
  onToggle: () => void
}) {
  const { t } = useTranslation('finance')
  const assessment = assessBankSuggestion(suggestion, referenceText)
  const otherInvoice =
    assessment.hasReferenceConflict && !isCombined
      ? findOtherInvoiceNumber(
          referenceText,
          suggestion.invoiceNumber,
          suggestion.reasons.some((reason) => reason.code === 'INVOICE_NO_IN_REFERENCE'),
        )
      : null

  const headerId = `${useId()}-header`
  const buttonId = `${headerId}-pick`

  return (
    <div className="flex items-stretch gap-1">
      <SuggestionCheck invoiceNumber={suggestion.invoiceNumber} index={index} checked={isChecked} onToggle={onToggle} />
      {/* The button's ::after covers the whole card, so a click anywhere but the invoice link picks it. */}
      <div
        data-suggestion-card={index}
        className={cn(
          'relative min-w-0 flex-1 rounded-md border p-3 transition-colors duration-150 has-[button:focus-visible]:ring-1 has-[button:focus-visible]:ring-ring',
          isSelected || isChecked ? 'border-foreground bg-muted/60' : 'border-border bg-card hover:bg-muted/40',
        )}
      >
        <div id={headerId} className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            {index < 3 ? (
              <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
                {index + 1}
              </kbd>
            ) : null}
            <BankInvoiceLink invoiceId={suggestion.invoiceId} invoiceNumber={suggestion.invoiceNumber} isBill={isBill} />
            {isCombined ? (
              <Badge variant="default">{t('bankReconciliation.combinedBadge')}</Badge>
            ) : (
              <ConfidenceBadge confidence={assessment.confidence} />
            )}
          </div>
          <div className="text-right text-sm tabular-nums">
            <span className="font-semibold text-foreground">
              {t('bankReconciliation.suggestedLabel', {
                amount: formatCurrency(Number(suggestion.suggestedAmount)),
              })}
            </span>
            <span className="ml-2 text-xs text-muted-foreground">
              {t('bankReconciliation.outstandingLabel', {
                amount: formatCurrency(Number(suggestion.outstandingAmount)),
              })}
            </span>
          </div>
        </div>

        <button
          type="button"
          id={buttonId}
          aria-labelledby={`${headerId} ${buttonId}`}
          data-suggestion-index={index}
          onClick={onSelect}
          onKeyDown={(event) => {
            if (event.key !== ' ') return
            event.preventDefault()
            onToggle()
          }}
          className="block w-full text-left after:absolute after:inset-0 focus-visible:outline-none"
        >
          <BankInvoiceFacts invoice={suggestion} className="mt-1" />
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-0.5 text-xs tabular-nums text-muted-foreground" data-remaining>
            <span>
              {t('bankReconciliation.remainingInvoiceLabel', {
                amount: formatCurrency(Number(suggestion.remainingInvoiceAmount)),
              })}
            </span>
            <span>
              {t('bankReconciliation.remainingTransferLabel', {
                amount: formatCurrency(Number(suggestion.unallocatedTransferAmount)),
              })}
            </span>
          </div>
          {otherInvoice ? (
            <p className="mt-2 text-sm font-medium text-destructive" role="status" data-reference-conflict>
              {t('bankReconciliation.referenceConflictWarning', { number: otherInvoice })}
            </p>
          ) : null}

          {suggestion.reasons.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-1.5" data-reasons>
              {suggestion.reasons.map((reason, reasonIdx) => (
                <Badge key={`${reason.code}-${reasonIdx}`} variant="secondary">
                  {t(`bankReconciliation.reasons.${reason.code}`, {
                    value: formatReasonValue(reason.code, reason.value),
                  })}
                </Badge>
              ))}
            </div>
          ) : null}
        </button>
      </div>
    </div>
  )
}

function SelectionSummary({ checks, available }: { checks: BankSuggestionChecks; available: string }) {
  const { t } = useTranslation('finance')
  const { plan } = checks
  if (checks.checkedIds.length === 0) return null
  return (
    <div
      role="status"
      data-selection-summary
      className="flex flex-wrap gap-x-4 gap-y-0.5 rounded-md bg-muted/50 px-3 py-2 text-sm font-medium tabular-nums text-foreground"
    >
      <span>
        {t('bankReconciliation.selection.summary', {
          selected: formatCurrency(plan.totalCents / 100),
          total: formatCurrency(Number(available)),
        })}
      </span>
      <span>
        {t('bankReconciliation.selection.remaining', {
          amount: formatCurrency(Number(centsToAmount(plan.remainingCents))),
        })}
      </span>
      {plan.overflow ? (
        <span className="text-destructive">{t('bankReconciliation.selection.overflow')}</span>
      ) : null}
    </div>
  )
}

function NamedDifference(props: {
  suggestions: readonly BankSuggestion[]
  referenceText: string | null | undefined
  available: string
}) {
  const { t } = useTranslation('finance')
  const difference = findNamedDifference(props.suggestions, props.referenceText, props.available)
  if (!difference) return null
  const { sumCents, differenceCents } = difference
  return (
    <p role="status" data-named-difference className="text-sm font-medium tabular-nums text-destructive">
      {t(`bankReconciliation.namedDifference.${differenceCents > 0 ? 'over' : 'under'}`, {
        sum: formatCurrency(sumCents / 100),
        difference: formatCurrency(Math.abs(differenceCents) / 100),
      })}
    </p>
  )
}

function formatSignedAmount(tx: Pick<BankTransactionItem, 'amount' | 'is_credit' | 'currency'>) {
  const amount = Number(tx.amount)
  return formatCurrency(tx.is_credit ? amount : -amount, tx.currency)
}

function CollectiveHint({ count }: { count: number | null | undefined }) {
  const { t } = useTranslation('finance')
  if (!count) return null
  return (
    <span data-testid="bank-collective-hint" className="shrink-0 font-medium text-foreground">
      {t('bankReconciliation.collectiveBooking', { n: count })}
    </span>
  )
}

function ReferenceFields({ transaction }: { transaction: BankTransactionItem }) {
  const { t } = useTranslation('finance')
  if (!transaction.reference_text && !transaction.bank_ref) return null
  return (
    <div className="mt-2 flex flex-col gap-2 text-sm xl:flex-row xl:flex-wrap">
      {transaction.collective_count ? (
        <p className="w-full rounded bg-muted/50 px-2.5 py-1.5 font-medium text-foreground">
          {t('bankReconciliation.collectiveBooking', { n: transaction.collective_count })}
        </p>
      ) : null}
      {transaction.reference_text ? (
        <p className="min-w-0 break-words rounded bg-muted/50 px-2.5 py-1.5 text-foreground xl:flex-1">
          <span className="mr-1.5 text-xs text-muted-foreground">{t('bankReconciliation.referenceLabel')}:</span>
          {transaction.reference_text}
        </p>
      ) : null}
      {transaction.bank_ref ? (
        <p className="min-w-0 break-words rounded bg-muted/50 px-2.5 py-1.5 text-foreground">
          <span className="mr-1.5 text-xs text-muted-foreground">{t('bankReconciliation.bankRefLabel')}:</span>
          <span className="break-all tabular-nums">{transaction.bank_ref}</span>
        </p>
      ) : null}
    </div>
  )
}

function TransactionSummaryHeader({ transaction }: { transaction: BankTransactionItem }) {
  const { t } = useTranslation('finance')

  return (
    <CardHeader className="pb-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <CardTitle className="flex items-center gap-2 text-lg">
            <Landmark className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            <span>
              {transaction.remitter_name ??
                (transaction.is_credit
                  ? t('bankReconciliation.unknownRemitter')
                  : t('bankReconciliation.unknownPayee'))}
            </span>
          </CardTitle>
          <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>
              {t('bankReconciliation.bookingDateLabel')}: {formatDate(transaction.booking_date)}
            </span>
            {transaction.remitter_iban_last4 ? (
              <span>
                {t('bankReconciliation.ibanMask', { last4: transaction.remitter_iban_last4 })}
              </span>
            ) : null}
          </div>
          <PartialSummary tx={transaction} className="text-sm" />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {transaction.is_return_debit ? (
            <ReturnDebitBadge />
          ) : isPartiallyAllocated(transaction) ? (
            <Badge variant="secondary">{t('bankReconciliation.partialBadge')}</Badge>
          ) : transaction.status !== 'UNMATCHED' ? (
            <StatusBadge status={transaction.status} />
          ) : null}
          <div className="text-xl font-semibold tabular-nums text-foreground">
            {formatSignedAmount(transaction)}
          </div>
        </div>
      </div>
      <ReferenceFields transaction={transaction} />
    </CardHeader>
  )
}

function SuggestionsSection({
  suggestions,
  referenceText,
  isLoading,
  isError,
  onRetry,
  selectedIndex,
  onSelect,
  checks,
  availableAmount,
  onToggle,
  isBill,
}: {
  isBill: boolean
  suggestions: readonly BankSuggestion[]
  referenceText: string | null | undefined
  isLoading: boolean
  isError: boolean
  onRetry: () => void
  selectedIndex: number
  onSelect: (index: number) => void
  checks: BankSuggestionChecks
  availableAmount: string
  onToggle: (invoiceId: string) => void
}) {
  const { t } = useTranslation(['finance', 'common'])

  return (
    <div className="space-y-2">
      <h2 className="text-sm font-semibold text-foreground">
        {t('finance:bankReconciliation.suggestionsHeading')}
      </h2>
      {isLoading ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : isError ? (
        <div className="flex items-center justify-between rounded-md border border-border p-3">
          <p className="text-sm text-destructive">
            {t('finance:bankReconciliation.suggestionsLoadFailed')}
          </p>
          <Button variant="outline" size="sm" className="max-sm:min-h-11" onClick={onRetry}>
            {t('common:actions.retry')}
          </Button>
        </div>
      ) : suggestions.length === 0 ? (
        <p className="rounded-md border border-border p-3 text-sm text-muted-foreground">
          {t('finance:bankReconciliation.noSuggestions')}
        </p>
      ) : (
        <div className="space-y-2">
          {suggestions.map((suggestion, index) => (
            <SuggestionCard
              key={suggestion.invoiceId}
              suggestion={suggestion}
              referenceText={referenceText}
              index={index}
              isSelected={index === selectedIndex && checks.checkedIds.length === 0}
              isChecked={checks.checkedIds.includes(suggestion.invoiceId)}
              isCombined={checks.combinedIds.includes(suggestion.invoiceId)}
              isBill={isBill}
              onSelect={() => onSelect(index)}
              onToggle={() => onToggle(suggestion.invoiceId)}
            />
          ))}
          <NamedDifference suggestions={suggestions} referenceText={referenceText} available={availableAmount} />
          <SelectionSummary checks={checks} available={availableAmount} />
        </div>
      )}
    </div>
  )
}

function ShortcutHints({ canIgnore }: { canIgnore: boolean }) {
  const { t } = useTranslation('finance')
  return (
    <div className="hidden lg:[@media(pointer:fine)]:block">
      <InfoHint label={t('bankReconciliation.shortcuts.infoAria')}>
        <ul className="space-y-1 text-xs">
          <li>{t('bankReconciliation.shortcuts.navigate')}</li>
          <li>{t('bankReconciliation.shortcuts.select')}</li>
          <li>{t('bankReconciliation.shortcuts.toggle')}</li>
          <li>{t('bankReconciliation.shortcuts.search')}</li>
          <li>{t('bankReconciliation.shortcuts.confirm')}</li>
          {canIgnore ? <li>{t('bankReconciliation.shortcuts.ignore')}</li> : null}
        </ul>
      </InfoHint>
    </div>
  )
}

function IgnoreButton({
  isIgnoring,
  disabled,
  onIgnore,
}: {
  isIgnoring: boolean
  disabled: boolean
  onIgnore: () => void
}) {
  const { t } = useTranslation('finance')
  return (
    <Button
      variant="outline"
      className="max-sm:min-h-11"
      data-action-id={ENTITY_ACTION_IDS.bankTransactionIgnore}
      disabled={disabled}
      onClick={onIgnore}
    >
      {isIgnoring ? (
        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      ) : (
        <EyeOff className="mr-2 h-4 w-4" aria-hidden="true" />
      )}
      {isIgnoring ? t('bankReconciliation.actions.ignoring') : t('bankReconciliation.actions.ignore')}
    </Button>
  )
}

/** The confirm button with the visible reason while two suggestions are tied or a held bill lacks its note. */
function ConfirmAction({
  canConfirm,
  tiedCount,
  holdNoteMissing,
  isConfirming,
  isIgnoring,
  onConfirm,
}: {
  canConfirm: boolean
  tiedCount: number
  holdNoteMissing: boolean
  isConfirming: boolean
  isIgnoring: boolean
  onConfirm: () => void
}) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  const tiedReason = tiedCount > 0 ? t('bankReconciliation.tiedSuggestions', { count: tiedCount }) : null
  const reason = holdNoteMissing ? t('purchaseBills.payment.errors.holdNoteRequired') : tiedReason

  return (
    <div className="flex flex-col items-end gap-1">
      <Button
        className="max-sm:min-h-11"
        data-action-id={ENTITY_ACTION_IDS.bankTransactionConfirm}
        disabled={!canConfirm || isConfirming || isIgnoring}
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        onClick={onConfirm}
      >
        {isConfirming ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Check className="mr-2 h-4 w-4" aria-hidden="true" />
        )}
        {isConfirming
          ? t('bankReconciliation.actions.confirming')
          : t('bankReconciliation.actions.confirm')}
      </Button>
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}

function DetailActionFooter({
  isForeign,
  canIgnore,
  canConfirm,
  tiedCount,
  holdNoteMissing,
  isConfirming,
  isIgnoring,
  onConfirm,
  onIgnore,
}: {
  /** Nothing can be allocated: no confirm button and no allocation shortcuts. */
  isForeign: boolean
  canIgnore: boolean
  canConfirm: boolean
  tiedCount: number
  holdNoteMissing: boolean
  isConfirming: boolean
  isIgnoring: boolean
  onConfirm: () => void
  onIgnore: () => void
}) {
  return (
    <div
      data-detail-actions
      className="sticky bottom-0 flex flex-wrap lg:order-last lg:mt-auto items-center justify-end gap-3 border-t border-border bg-card pt-4 pb-4 max-sm:scroll-mb-24 [@media(pointer:fine)]:justify-between"
    >
      {isForeign ? null : <ShortcutHints canIgnore={canIgnore} />}

      <div className="ml-auto flex flex-wrap items-start gap-2">
        {canIgnore ? (
          <IgnoreButton isIgnoring={isIgnoring} disabled={isIgnoring || isConfirming} onIgnore={onIgnore} />
        ) : null}
        {isForeign ? null : (
          <ConfirmAction
            canConfirm={canConfirm}
            tiedCount={tiedCount}
            holdNoteMissing={holdNoteMissing}
            isConfirming={isConfirming}
            isIgnoring={isIgnoring}
            onConfirm={onConfirm}
          />
        )}
      </div>
    </div>
  )
}

function PersistentUndoFooter({
  isUndoing,
  onRequestUndo,
  pinned,
}: {
  /** No other action bar in the detail: keep this one visible while the content scrolls. */
  pinned: boolean
  isUndoing: boolean
  onRequestUndo: () => void
}) {
  const { t } = useTranslation('finance')

  return (
    <div
      className={cn(
        'flex items-center justify-end border-t border-border pt-4 max-sm:scroll-mb-24',
        pinned && 'lg:sticky lg:bottom-0 lg:mt-auto lg:bg-card lg:pb-4',
      )}
    >
      <Button
        variant="outline"
        className="max-sm:min-h-11"
        data-action-id={ENTITY_ACTION_IDS.bankTransactionUndo}
        disabled={isUndoing}
        onClick={onRequestUndo}
      >
        {isUndoing ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : (
          <Undo2 className="mr-2 h-4 w-4" aria-hidden="true" />
        )}
        {isUndoing
          ? t('bankReconciliation.actions.undoing')
          : t('bankReconciliation.actions.undo')}
      </Button>
    </div>
  )
}

export type BankUndoAllocation = { id: string; invoiceNumber: string; amount: string }

export type BankUndoDialogTarget = {
  transactionId: string
  expectedVersion: number
  allocationId?: string
  status: 'MATCHED' | 'IGNORED'
  remitterName: string | null
  amount: string
  /** Currency of the statement line; Euro when unknown. */
  currency?: string
  invoiceNumber?: string
  /** A debit over several bills: undo takes back all of them (AUT-4617). */
  collective?: boolean
  /** Statement day of an invoice payment that undo books a reversal for; asks for the reversal date (AUT-4612). */
  paymentDay?: string
  /** Only a recorded transfer that was linked: undo removes the link and keeps the payment (AUT-2913). */
  linked?: boolean
  /** Allocations of a multi-invoice confirmation, each undoable on its own. */
  allocations?: BankUndoAllocation[]
}

function UndoAllocationList({
  allocations,
  disabled,
  onUndo,
}: {
  allocations: readonly BankUndoAllocation[]
  disabled: boolean
  onUndo: (allocationId: string) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <ul className="space-y-2" data-undo-allocations>
      {allocations.map((allocation) => (
        <li key={allocation.id} className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate tabular-nums">
            {allocation.invoiceNumber} · {formatCurrency(Number(allocation.amount))}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="min-h-11 shrink-0"
            disabled={disabled}
            aria-label={t('bankReconciliation.undoDialog.allocationUndoLabel', {
              invoiceNumber: allocation.invoiceNumber,
            })}
            onClick={() => onUndo(allocation.id)}
          >
            {t('bankReconciliation.actions.undo')}
          </Button>
        </li>
      ))}
    </ul>
  )
}

type UndoCopy = { title: string; message: string; confirmLabel: string }
type FinanceT = ReturnType<typeof useTranslation<'finance'>>['t']

function ignoredUndoCopy(t: FinanceT, remitter: string, amount: string): UndoCopy {
  return {
    title: t('bankReconciliation.undoDialog.ignoreTitle'),
    message: t('bankReconciliation.undoDialog.ignoreMessage', { remitter, amount }),
    confirmLabel: t('bankReconciliation.undoDialog.confirm'),
  }
}

function splitUndoCopy(t: FinanceT, remitter: string, allocations: readonly BankUndoAllocation[]): UndoCopy {
  const total = formatCurrency(allocations.reduce((sum, a) => sum + Number(a.amount), 0))
  return {
    title: t('bankReconciliation.undoDialog.title'),
    message: t('bankReconciliation.undoDialog.splitMessage', { remitter, amount: total }),
    confirmLabel: t('bankReconciliation.undoDialog.confirmAll'),
  }
}

function matchedUndoCopy(t: FinanceT, target: BankUndoDialogTarget | null, remitter: string, amount: string): UndoCopy {
  const invoiceNumber = target?.invoiceNumber
  if (target?.collective) {
    return {
      title: t('bankReconciliation.undoDialog.title'),
      message: t('bankReconciliation.undoDialog.collectiveMessage', { remitter, amount }),
      confirmLabel: t('bankReconciliation.undoDialog.confirm'),
    }
  }
  return {
    title: t('bankReconciliation.undoDialog.title'),
    message: target?.linked
      ? t('bankReconciliation.undoDialog.linkedMessage', { remitter, amount })
      : invoiceNumber
      ? t('bankReconciliation.undoDialog.allocationMessage', { remitter, amount, invoiceNumber })
      : t('bankReconciliation.undoDialog.message', { remitter, amount }),
    confirmLabel: t('bankReconciliation.undoDialog.confirm'),
  }
}

function useUndoDialogCopy(target: BankUndoDialogTarget | null): UndoCopy {
  const { t } = useTranslation('finance')
  const remitter = target?.remitterName ?? t('bankReconciliation.unknownRemitter')
  const amount = target ? formatCurrency(Number(target.amount), target.currency) : ''
  if (target?.status === 'IGNORED') return ignoredUndoCopy(t, remitter, amount)
  if (target?.allocations) return splitUndoCopy(t, remitter, target.allocations)
  return matchedUndoCopy(t, target, remitter, amount)
}

type UndoDialogProps = {
  target: BankUndoDialogTarget | null
  isUndoing: boolean
  onConfirm: (allocationId?: string, reversalDate?: string) => void
  onOpenChange: (open: boolean) => void
}

function UndoDialogBody({ target, isUndoing, onConfirm }: Omit<UndoDialogProps, 'onOpenChange'>) {
  const { t } = useTranslation(['finance', 'common'])
  const copy = useUndoDialogCopy(target)
  const [date, setDate] = useState(todayInputValue)
  const confirm = guardDateSave((allocationId?: string) => onConfirm(allocationId, chosenReversalDate(date)))

  return (
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle>{copy.title}</AlertDialogTitle>
        <AlertDialogDescription>{copy.message}</AlertDialogDescription>
      </AlertDialogHeader>
      {target?.paymentDay ? <ReversalDateField value={date} onChange={setDate} minDate={target.paymentDay} /> : null}
      {target?.allocations ? (
        <UndoAllocationList allocations={target.allocations} disabled={isUndoing} onUndo={confirm} />
      ) : null}
      <AlertDialogFooter>
        <AlertDialogCancel className="max-sm:min-h-11" disabled={isUndoing}>
          {t('common:actions.cancel')}
        </AlertDialogCancel>
        <AlertDialogAction
          className="max-sm:min-h-11"
          disabled={isUndoing}
          onClick={(event) => {
            event.preventDefault()
            confirm()
          }}
        >
          {isUndoing ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
          {isUndoing
            ? t('finance:bankReconciliation.actions.undoing')
            : copy.confirmLabel}
        </AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  )
}

export function UndoBankTransactionDialog({ onOpenChange, ...body }: UndoDialogProps) {
  return (
    <AlertDialog open={Boolean(body.target)} onOpenChange={onOpenChange}>
      <UndoDialogBody key={body.target?.transactionId ?? 'none'} {...body} />
    </AlertDialog>
  )
}

type DetailPaneProps = {
  transaction: BankTransactionItem | null
  suggestions: readonly BankSuggestion[]
  referencedInvoices: readonly BankReferencedInvoice[]
  recordedTransfers: readonly BankRecordedTransfer[]
  onLinkRecordedTransfer: (transfer: BankRecordedTransfer) => void
  isLinking: boolean
  legacyOpenItems: readonly BankLegacyOpenItem[]
  onFileLegacy: (item: BankLegacyOpenItem) => void
  isFilingLegacy: boolean
  isLoadingSuggestions: boolean
  isSuggestionsError: boolean
  onRetrySuggestions: () => void
  selectedSuggestionIndex: number
  onSelectSuggestion: (index: number) => void
  onToggleSuggestion: (invoiceId: string) => void
  checks: BankSuggestionChecks
  availableAmount: string
  manual: BankManualMatch
  writeOff: BankWriteOffChoice
  canConfirm: boolean
  /** Equally good top suggestions while none is picked, else 0. */
  tiedCount: number
  onConfirm: () => void
  onIgnore: () => void
  /** Set only for an open supplier debit that may settle several bills. */
  onCollect?: () => void
  /** AUT-2925: set only for open incoming money without an invoice. */
  onCustomerMoney?: () => void
  onSupplierBonus?: () => void
  onRequestUndo: () => void
  onRequestAllocationUndo: (allocation: BankTransactionAllocation) => void
  canUndoTransaction: boolean
  isConfirming: boolean
  isIgnoring: boolean
  isUndoing: boolean
}

function MoneyWithoutInvoiceButtons({
  onCustomerMoney,
  onSupplierBonus,
  disabled,
}: {
  onCustomerMoney?: () => void
  onSupplierBonus?: () => void
  disabled: boolean
}) {
  const { t } = useTranslation('finance')
  if (!onCustomerMoney || !onSupplierBonus) return null
  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <Button
        variant="outline"
        className="min-h-11"
        data-action-id={ENTITY_ACTION_IDS.bankTransactionCustomerMoney}
        disabled={disabled}
        onClick={onCustomerMoney}
      >
        <Wallet className="mr-2 h-4 w-4" aria-hidden="true" />
        {t('bankReconciliation.money.open')}
      </Button>
      <Button
        variant="outline"
        className="min-h-11"
        data-action-id={ENTITY_ACTION_IDS.bankTransactionSupplierBonus}
        disabled={disabled}
        onClick={onSupplierBonus}
      >
        <Gift className="mr-2 h-4 w-4" aria-hidden="true" />
        {t('bankReconciliation.bonus.open')}
      </Button>
    </div>
  )
}

function CollectiveButton({ onCollect, disabled }: { onCollect?: () => void; disabled: boolean }) {
  const { t } = useTranslation('finance')
  if (!onCollect) return null
  return (
    <Button
      variant="outline"
      className="min-h-11 w-full sm:w-auto sm:self-start"
      data-action-id={ENTITY_ACTION_IDS.bankTransactionCollective}
      disabled={disabled}
      onClick={onCollect}
    >
      <Layers className="mr-2 h-4 w-4" aria-hidden="true" />
      {t('bankReconciliation.collective.open')}
    </Button>
  )
}

/** Ways to allocate a Euro booking: the ranked suggestions and the invoice or bill search. */
function AllocationPicker({
  transaction,
  suggestions,
  isLoadingSuggestions,
  isSuggestionsError,
  onRetrySuggestions,
  selectedSuggestionIndex,
  onSelectSuggestion,
  onToggleSuggestion,
  checks,
  availableAmount,
  manual,
  writeOff,
  isBusy,
  onConfirm,
}: Pick<
  DetailPaneProps,
  | 'suggestions'
  | 'isLoadingSuggestions'
  | 'isSuggestionsError'
  | 'onRetrySuggestions'
  | 'selectedSuggestionIndex'
  | 'onSelectSuggestion'
  | 'onToggleSuggestion'
  | 'checks'
  | 'availableAmount'
  | 'manual'
  | 'writeOff'
  | 'onConfirm'
> & {
  transaction: BankTransactionItem
  isBusy: boolean
}) {
  // A debit settles incoming bills, so its suggestions and search hits link there.
  const isBill = !transaction.is_credit
  return (
    <>
      <SuggestionsSection
        suggestions={suggestions}
        referenceText={transaction.reference_text}
        isLoading={isLoadingSuggestions}
        isError={isSuggestionsError}
        onRetry={onRetrySuggestions}
        selectedIndex={selectedSuggestionIndex}
        onSelect={onSelectSuggestion}
        checks={checks}
        availableAmount={availableAmount}
        onToggle={onToggleSuggestion}
        isBill={isBill}
      />
      <ManualMatchSection manual={manual} isBill={isBill} disabled={isBusy} onSubmit={onConfirm} />
      <BankWriteOffChoiceSection writeOff={writeOff} disabled={isBusy} />
    </>
  )
}

function OpenTransactionPanel({
  transaction,
  canConfirm,
  tiedCount,
  onConfirm,
  onIgnore,
  onCollect,
  onCustomerMoney,
  onSupplierBonus,
  isConfirming,
  isIgnoring,
  ...picker
}: Omit<
  DetailPaneProps,
  | 'transaction'
  | 'referencedInvoices'
  | 'recordedTransfers'
  | 'onLinkRecordedTransfer'
  | 'isLinking'
  | 'legacyOpenItems'
  | 'onFileLegacy'
  | 'isFilingLegacy'
  | 'onRequestUndo'
  | 'onRequestAllocationUndo'
  | 'canUndoTransaction'
  | 'isUndoing'
> & {
  transaction: BankTransactionItem
}) {
  const isForeign = transaction.currency !== 'EUR'
  return (
    <>
      {isForeign ? (
        <ForeignCurrencyNotice />
      ) : (
        <>
          <CollectiveButton onCollect={onCollect} disabled={isConfirming || isIgnoring} />
          <MoneyWithoutInvoiceButtons
            onCustomerMoney={onCustomerMoney}
            onSupplierBonus={onSupplierBonus}
            disabled={isConfirming || isIgnoring}
          />
          <AllocationPicker
            {...picker}
            transaction={transaction}
            isBusy={isConfirming || isIgnoring}
            onConfirm={onConfirm}
          />
        </>
      )}
      <DetailActionFooter
        isForeign={isForeign}
        canIgnore={transaction.status === 'UNMATCHED'}
        canConfirm={canConfirm}
        tiedCount={tiedCount}
        holdNoteMissing={picker.manual.holdNoteMissing}
        isConfirming={isConfirming}
        isIgnoring={isIgnoring}
        onConfirm={onConfirm}
        onIgnore={onIgnore}
      />
    </>
  )
}

/** What the reference of an open transaction points to besides the invoice suggestions. */
function ReferenceMatchNotices({
  isConfirming,
  isIgnoring,
  recordedTransfers,
  isLinking,
  onLinkRecordedTransfer,
  referencedInvoices,
  legacyOpenItems,
  isFilingLegacy,
  onFileLegacy,
}: Pick<
  DetailPaneProps,
  | 'recordedTransfers'
  | 'isLinking'
  | 'onLinkRecordedTransfer'
  | 'referencedInvoices'
  | 'legacyOpenItems'
  | 'isFilingLegacy'
  | 'onFileLegacy'
  | 'isConfirming'
  | 'isIgnoring'
>) {
  const isBusy = isConfirming || isIgnoring
  return (
    <>
      <RecordedTransfersSuggestion
        transfers={recordedTransfers}
        isBusy={isBusy}
        isLinking={isLinking}
        onLink={onLinkRecordedTransfer}
      />
      <ReferencedInvoicesNotice invoices={referencedInvoices} />
      <LegacyOpenItemsNotice
        items={legacyOpenItems}
        disabled={isFilingLegacy || isBusy}
        isFiling={isFilingLegacy}
        onFile={onFileLegacy}
      />
    </>
  )
}

/** A debit over several bills is undone as a whole (AUT-4617). */
function canUndoSingleAllocation(transaction: BankTransactionItem, allowed: boolean): boolean {
  return allowed && (transaction.is_credit || (transaction.allocations?.length ?? 0) <= 1)
}

export function TransactionDetailPane({
  transaction,
  referencedInvoices,
  recordedTransfers,
  onLinkRecordedTransfer,
  isLinking,
  legacyOpenItems,
  onFileLegacy,
  isFilingLegacy,
  onRequestAllocationUndo,
  returnDebit,
  canManageReturn,
  ...pane
}: DetailPaneProps & { returnDebit: BankReturnDebitState; canManageReturn: boolean }) {
  const { t } = useTranslation('finance')
  if (!transaction) return null
  const isOpen = isOpenBankTransaction(transaction)

  // Desktop: the card fills the column, so the action bar sits at the bottom edge, below the toasts.
  return (
    <Card className="lg:flex lg:shrink-0 lg:grow lg:flex-col">
      <TransactionSummaryHeader transaction={transaction} />
      <CardContent className="space-y-4 lg:flex lg:grow lg:flex-col lg:gap-4 lg:space-y-0">
        <BankAllocationList
          allocations={transaction.allocations ?? []}
          canUndo={canUndoSingleAllocation(transaction, pane.canUndoTransaction)}
          isUndoing={pane.isUndoing}
          onRequestUndo={onRequestAllocationUndo}
        />
        <IgnoredDetailInfo tx={transaction} />
        {transaction.is_return_debit && transaction.status === 'MATCHED' ? (
          <p className="text-sm text-muted-foreground" data-testid="bank-return-linked">
            {t('bankReconciliation.returnDebit.linked')}
          </p>
        ) : null}
        {returnDebit.isReturnDebit ? (
          <BankReturnDebitPanel
            currency={transaction.currency}
            state={returnDebit}
            canManage={canManageReturn}
            isIgnoring={pane.isIgnoring}
            onIgnore={pane.onIgnore}
          />
        ) : null}
        {isOpen ? (
          <>
          <ReferenceMatchNotices
            isConfirming={pane.isConfirming}
            isIgnoring={pane.isIgnoring}
            recordedTransfers={recordedTransfers}
            isLinking={isLinking}
            onLinkRecordedTransfer={onLinkRecordedTransfer}
            referencedInvoices={referencedInvoices}
            legacyOpenItems={legacyOpenItems}
            isFilingLegacy={isFilingLegacy}
            onFileLegacy={onFileLegacy}
          />
          <OpenTransactionPanel
            {...pane}
            transaction={transaction}
          />
          </>
        ) : null}
        {pane.canUndoTransaction ? (
          <PersistentUndoFooter pinned={!isOpen} isUndoing={pane.isUndoing} onRequestUndo={pane.onRequestUndo} />
        ) : null}
      </CardContent>
    </Card>
  )
}
