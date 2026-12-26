import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Upload } from 'lucide-react'
import {
  useBankAccountIbans,
  type BankTransactionStatus,
  type BankTransactionSummary,
} from '@/api/useBankReconciliation'
import { PageHeader } from '@/components/layout/PageHeader'
import { ListSiteScopeNote } from '@/features/site-scope/SiteScopeNote'
import { BankIgnoreReasonDialog } from '@/components/finance/bank-ignore-reason-dialog'
import { BankIgnoreRulesButton, BankMoneyDialogs } from './BankMoneyDialogs'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { BankTransactionFilterBar } from '@/components/finance/bank-transaction-filters'
import { formatCurrency } from '@/lib/format'
import { cn } from '@/lib/utils'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { BankCollectiveDialog } from '@/components/finance/bank-collective-dialog'
import { BankAccountingButton, BankAccountingSheet, useBankAccountingSheet } from '@/components/finance/BankAccountingSheet'
import { BankImportStatus } from '@/components/finance/BankImportStatus'
import {
  TransactionDetailPane,
  TransactionListPane,
  UndoBankTransactionDialog,
} from '@/components/finance/bank-reconciliation-parts'
import { InfiniteListRefreshNotice } from '@/components/list/InfiniteListRefreshNotice'
import { DuplicateRecordedTransferDialog } from '@/components/finance/bank-recorded-transfers'
import { BankDetailSlot } from '@/components/finance/bank-detail-slot'
import { BankDetailColumn, BankListColumn, BankWorkspace } from '@/components/finance/bank-workspace'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { IgnoredKindFilter } from '@/components/finance/bank-ignored-info'
import { BankBatchNotice, BankBulkDialog } from '@/components/finance/bank-bulk-confirm'
import { BankMatchToolbar } from '@/components/finance/bank-match-quality'
import { useBankReconciliationReview } from './useBankReconciliationReview'

/** Below `lg` the grid is one column, so the detail opens as a full-screen sheet. */
const DETAIL_INLINE_MIN_WIDTH = 1024

const STATUS_TABS = ['UNMATCHED', 'MATCHED', 'IGNORED'] as const

const TAB_LABEL_KEYS = {
  UNMATCHED: 'bankReconciliation.filters.unmatched',
  MATCHED: 'bankReconciliation.filters.matched',
  IGNORED: 'bankReconciliation.filters.ignored',
} as const

function tabCount(summary: BankTransactionSummary | undefined, status: BankTransactionStatus) {
  if (!summary) return null
  if (status === 'UNMATCHED') return summary.unmatchedCount
  return status === 'MATCHED' ? summary.matchedCount : summary.ignoredCount
}

function OpenSummary({ summary }: { summary: BankTransactionSummary | undefined }) {
  const { t } = useTranslation('finance')
  if (!summary) return null
  // The count stands beside the Euro sum, so foreign bookings are named only in the addition (AUT-2920).
  const foreignCount = summary.unmatchedForeignCount ?? 0
  return (
    <p className="text-sm font-medium lg:mb-2" data-testid="bank-open-summary">
      {t('bankReconciliation.openSummary', {
        count: summary.unmatchedCount - foreignCount,
        amount: formatCurrency(Number(summary.unmatchedOpenAmount)),
      })}
      {foreignCount > 0 ? ` ${t('bankReconciliation.openSummaryForeign', { count: foreignCount })}` : null}
    </p>
  )
}

/**
 * Wide: the toolbar stays above the tabs. Phone and tablet: tabs come first, then the open sum and the
 * toolbar, with smaller gaps so transactions start higher up.
 */
function pageLayout(
  compact: boolean,
  toolbar: React.ReactNode,
  { status, summary, periodReversed }: CompactIntroProps,
) {
  if (!compact) {
    return { page: 'space-y-3', header: 'mb-0', content: 'mt-3', aboveTabs: toolbar, belowTabs: null }
  }
  const belowTabs = (
    <div className="mt-3 space-y-3">
      {status === 'UNMATCHED' && !periodReversed ? <OpenSummary summary={summary} /> : null}
      {toolbar}
    </div>
  )
  return { page: 'space-y-3', header: 'mb-3', content: 'mt-3', aboveTabs: null, belowTabs }
}

type CompactIntroProps = {
  status: BankTransactionStatus
  summary: BankTransactionSummary | undefined
  periodReversed: boolean
}

type IgnoredKindProps = React.ComponentProps<typeof IgnoredKindFilter>

/** Open sum above the Offen list, kind switch above the Ignoriert list. */
function TabIntro({
  status,
  summary,
  summaryShownAbove,
  ignoredKind,
  onIgnoredKindChange,
}: {
  status: BankTransactionStatus
  summary: BankTransactionSummary | undefined
  summaryShownAbove: boolean
  ignoredKind: IgnoredKindProps['value']
  onIgnoredKindChange: IgnoredKindProps['onChange']
}) {
  if (status === 'UNMATCHED') return summaryShownAbove ? null : <OpenSummary summary={summary} />
  if (status === 'IGNORED') return <IgnoredKindFilter value={ignoredKind} onChange={onIgnoredKindChange} />
  return null
}

function StatusTabs({ summary }: { summary: BankTransactionSummary | undefined }) {
  const { t } = useTranslation('finance')
  return (
    <TabsList>
      {STATUS_TABS.map((status) => {
        const count = tabCount(summary, status)
        return (
          <TabsTrigger key={status} value={status} className="max-lg:min-h-11">
            {t(TAB_LABEL_KEYS[status])}
            {count === null ? null : <span className="ml-1.5 tabular-nums text-muted-foreground">{count}</span>}
          </TabsTrigger>
        )
      })}
    </TabsList>
  )
}

export default function BankReconciliationPage() {
  const { t } = useTranslation('finance')
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const triggerUpload = useCallback(() => {
    fileInputRef.current?.click()
  }, [])

  const accounting = useBankAccountingSheet()
  const accountIbans = useBankAccountIbans()

  const compact = useIsBelowWidth(DETAIL_INLINE_MIN_WIDTH)
  const review = useBankReconciliationReview(triggerUpload, compact, accounting.openAccounting)

  const listLoading = review.transactionsQuery.isLoading || review.transactionsQuery.isPlaceholderData
  const suggestionsLoading =
    review.suggestionsQuery.isLoading || (review.suggestions.length === 0 && review.suggestionsQuery.isFetching)
  const referencedInvoices = review.suggestionsQuery.data?.referencedInvoices ?? []

  const toolbar = (
    <>
      <BankImportStatus collapsible={compact} />
      <BankTransactionFilterBar
        collapsible={compact}
        search={review.filterState.searchDraft}
        onSearchChange={review.filterState.setSearchDraft}
        period={review.filterState.filters}
        onPeriodChange={review.filterState.setPeriod}
        hasFilters={review.filterState.hasFilters}
        periodReversed={review.filterState.periodReversed}
        onClear={review.filterState.clear}
        accounts={accountIbans}
        account={review.filterState.filters.iban}
        onAccountChange={review.filterState.setIban}
      />
    </>
  )

  const layout = pageLayout(compact, toolbar, {
    status: review.statusFilter,
    summary: review.summary,
    periodReversed: review.filterState.periodReversed,
  })

  return (
    <div className={cn('pb-20 sm:pb-0', layout.page)} data-bank-page>
      <PageHeader
        className={layout.header}
        title={t('bankReconciliation.title')}
        description={<ListSiteScopeNote />}
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xml,.053,application/xml,text/xml"
              className="sr-only"
              tabIndex={-1}
              aria-hidden="true"
              aria-label={t('bankReconciliation.aria.uploadInput')}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) {
                  void review.handleUploadFile(file)
                }
              }}
            />
            <BankAccountingButton enabled={accounting.canExport} summary={review.summary} onOpen={accounting.openAccounting} />
            <BankIgnoreRulesButton canManage={review.canManageReconciliation} onOpen={review.money.openRules} />
            <Button
              variant="outline"
              className="max-lg:min-h-11"
              data-action-id={ENTITY_ACTION_IDS.bankStatementUpload}
              disabled={review.isUploading}
              onClick={triggerUpload}
            >
              {review.isUploading ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Upload className="mr-2 h-4 w-4" aria-hidden="true" />
              )}
              {review.isUploading
                ? t('bankReconciliation.uploading')
                : t('bankReconciliation.uploadStatement')}
            </Button>
            <InfoHint label={t('bankReconciliation.uploadFormatHintLabel')} data-testid="bank-statement-format-hint">
              {t('bankReconciliation.uploadFormatHint')}
            </InfoHint>
          </>
        }
      />

      {layout.aboveTabs}

      <BankBatchNotice bulk={review.bulk} />

      <Tabs
        value={review.statusFilter}
        onValueChange={(value) => review.setStatusFilter(value as BankTransactionStatus)}
      >
        <StatusTabs summary={review.summary} />
        {layout.belowTabs}

        {STATUS_TABS.map((status) => (
          <TabsContent key={status} value={status} className={layout.content}>
            {review.statusFilter === status && !review.filterState.periodReversed ? (
              <>
              <TabIntro
                status={status}
                summary={review.summary}
                summaryShownAbove={compact}
                ignoredKind={review.ignoredKind}
                onIgnoredKindChange={review.setIgnoredKind}
              />
              {status === 'UNMATCHED' ? (
                <BankMatchToolbar bulk={review.bulk} match={review.filterState.match} onMatchChange={review.filterState.setMatch} />
              ) : null}
              <BankWorkspace compact={compact}>
                <BankListColumn selectedId={review.selectedTx?.id ?? null}>
                  <InfiniteListRefreshNotice queryKey={review.transactionsQueryKey} />
                  <TransactionListPane
                    transactions={review.transactions}
                    qualities={review.bulk.qualities}
                    statusFilter={review.statusFilter}
                    hasFilters={review.filterState.hasFilters}
                    isLoading={listLoading}
                    isError={review.transactionsQuery.isError}
                    onRetry={() => void review.transactionsQuery.refetch()}
                    selectedTxId={review.selectedTx?.id ?? null}
                    onSelect={review.selectTx}
                    hasNextPage={review.transactionsQuery.hasNextPage}
                    isFetchingNextPage={review.transactionsQuery.isFetchingNextPage}
                    onLoadMore={() => void review.transactionsQuery.fetchNextPage()}
                    onUploadClick={triggerUpload}
                    showAccount={accountIbans.length > 1}
                  />
                </BankListColumn>

                <BankDetailColumn
                  transactionId={review.selectedTx?.id ?? null}
                  suggestionIndex={review.selectedSuggestionIndex}
                >
                  <BankDetailSlot
                    compact={compact}
                    open={review.detailOpen}
                    transaction={review.selectedTx}
                    onBack={review.closeDetail}
                  >
                  <TransactionDetailPane
                    transaction={review.selectedTx}
                    suggestions={review.suggestions}
                    referencedInvoices={referencedInvoices}
                    recordedTransfers={review.recordedTransfers}
                    onLinkRecordedTransfer={(transfer) => void review.handleLink(transfer)}
                    isLinking={review.isLinking}
                    legacyOpenItems={review.legacyOpenItems}
                    onFileLegacy={(item) => void review.fileLegacy(item)}
                    isFilingLegacy={review.isFilingLegacy}
                    isLoadingSuggestions={suggestionsLoading}
                    isSuggestionsError={review.suggestionsQuery.isError}
                    onRetrySuggestions={() => void review.suggestionsQuery.refetch()}
                    selectedSuggestionIndex={review.selectedSuggestionIndex}
                    onSelectSuggestion={review.selectSuggestion}
                    onToggleSuggestion={review.toggleSuggestion}
                    checks={review.checks}
                    availableAmount={review.availableAmount}
                    manual={review.manual}
                    writeOff={review.writeOff}
                    canConfirm={review.canConfirm}
                    tiedCount={review.tiedCount}
                    onConfirm={() => void review.handleConfirm()}
                    onIgnore={review.requestIgnore}
                    onCollect={review.collective.request}
                    onCustomerMoney={review.money.onCustomerMoney}
                    onSupplierBonus={review.money.onSupplierBonus}
                    onRequestUndo={review.requestUndoConfirmation}
                    onRequestAllocationUndo={review.requestAllocationUndo}
                    canUndoTransaction={review.canUndoTransaction}
                    returnDebit={review.returnDebit}
                    canManageReturn={review.canManageReconciliation}
                    isConfirming={review.isConfirming}
                    isIgnoring={review.isIgnoring}
                    isUndoing={review.isUndoing}
                  />
                  </BankDetailSlot>
                </BankDetailColumn>
              </BankWorkspace>
              </>
            ) : null}
          </TabsContent>
        ))}
      </Tabs>

      <BankAccountingSheet open={accounting.open} onOpenChange={accounting.setOpen} />

      <BankIgnoreReasonDialog
        open={review.ignoreDialogOpen}
        onOpenChange={review.setIgnoreDialogOpen}
        onSubmit={review.submitIgnore}
        canRemember={Boolean(review.selectedTx?.remitter_iban_last4)}
      />

      <BankMoneyDialogs transaction={review.selectedTx} money={review.money} />

      <BankBulkDialog bulk={review.bulk} />

      <BankCollectiveDialog
        transaction={review.selectedTx}
        open={review.collective.open}
        onOpenChange={review.collective.setOpen}
      />

      <DuplicateRecordedTransferDialog
        open={review.duplicateDialogOpen}
        isConfirming={review.isConfirming}
        onOpenChange={review.setDuplicateDialogOpen}
        onConfirm={() => void review.confirmDuplicate()}
      />

      <UndoBankTransactionDialog
        target={review.undoDialogTarget}
        isUndoing={review.isUndoing}
        onConfirm={review.confirmUndoDialog}
        onOpenChange={(open) => {
          if (!open) {
            review.setUndoDialogTarget(null)
          }
        }}
      />
    </div>
  )
}
