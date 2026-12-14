import { useCallback, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileSpreadsheet, Loader2, Upload } from 'lucide-react'
import type { BankTransactionStatus, BankTransactionSummary } from '@/api/useBankReconciliation'
import { PageHeader } from '@/components/layout/PageHeader'
import { BankIgnoreReasonDialog } from '@/components/finance/bank-ignore-reason-dialog'
import { Button } from '@/components/ui/button'
import { BankTransactionFilterBar } from '@/components/finance/bank-transaction-filters'
import { formatCurrency } from '@/lib/format'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { BankAccountingSheet } from '@/components/finance/BankAccountingSheet'
import { BankImportStatus } from '@/components/finance/BankImportStatus'
import {
  TransactionDetailPane,
  TransactionListPane,
  UndoBankTransactionDialog,
} from '@/components/finance/bank-reconciliation-parts'
import { BankDetailSlot } from '@/components/finance/bank-detail-slot'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useIsBelowWidth } from '@/hooks/use-mobile'
import { IgnoredKindFilter } from '@/components/finance/bank-ignored-info'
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
  return (
    <p className="mb-4 text-sm font-medium" data-testid="bank-open-summary">
      {t('bankReconciliation.openSummary', {
        count: summary.unmatchedCount,
        amount: formatCurrency(Number(summary.unmatchedOpenAmount)),
      })}
    </p>
  )
}

type IgnoredKindProps = React.ComponentProps<typeof IgnoredKindFilter>

/** Open sum above the Offen list, kind switch above the Ignoriert list. */
function TabIntro({
  status,
  summary,
  ignoredKind,
  onIgnoredKindChange,
}: {
  status: BankTransactionStatus
  summary: BankTransactionSummary | undefined
  ignoredKind: IgnoredKindProps['value']
  onIgnoredKindChange: IgnoredKindProps['onChange']
}) {
  if (status === 'UNMATCHED') return <OpenSummary summary={summary} />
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
          <TabsTrigger key={status} value={status} className="max-sm:min-h-11">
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

  const [accountingOpen, setAccountingOpen] = useState(false)
  const openAccounting = useCallback(() => setAccountingOpen(true), [])

  const compact = useIsBelowWidth(DETAIL_INLINE_MIN_WIDTH)
  const review = useBankReconciliationReview(triggerUpload, compact, openAccounting)
  const canExport = can(useAccess(), 'bank_reconciliation.manage')
  const followUpCount = review.summary?.followUpCount ?? 0

  const listLoading = review.transactionsQuery.isLoading || review.transactionsQuery.isPlaceholderData
  const suggestionsLoading =
    review.suggestionsQuery.isLoading || (review.suggestions.length === 0 && review.suggestionsQuery.isFetching)
  const referencedInvoices = review.suggestionsQuery.data?.referencedInvoices ?? []

  return (
    <div className="space-y-6 pb-20 sm:pb-0">
      <PageHeader
        className="mb-0"
        title={t('bankReconciliation.title')}
        description={<span data-testid="bank-statement-format-hint">{t('bankReconciliation.uploadFormatHint')}</span>}
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xml,.053,application/xml,text/xml"
              className="sr-only"
              aria-label={t('bankReconciliation.aria.uploadInput')}
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) {
                  void review.handleUploadFile(file)
                }
              }}
            />
            {canExport ? (
            <Button
              variant="outline"
              className="max-sm:min-h-11"
              data-action-id={ENTITY_ACTION_IDS.bankAccountingOpen}
              onClick={openAccounting}
            >
              <FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />
              {t('bankReconciliation.accounting.open')}
              {followUpCount > 0 ? (
                <span className="ml-1.5 tabular-nums text-muted-foreground" data-testid="bank-follow-up-count">
                  {followUpCount}
                </span>
              ) : null}
            </Button>
            ) : null}
            <Button
              variant="outline"
              className="max-sm:min-h-11"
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
          </>
        }
      />

      <BankImportStatus />
      <BankTransactionFilterBar
        search={review.filterState.searchDraft}
        onSearchChange={review.filterState.setSearchDraft}
        period={review.filterState.filters}
        onPeriodChange={review.filterState.setPeriod}
        hasFilters={review.filterState.hasFilters}
        onClear={review.filterState.clear}
      />

      <Tabs
        value={review.statusFilter}
        onValueChange={(value) => review.setStatusFilter(value as BankTransactionStatus)}
      >
        <StatusTabs summary={review.summary} />

        {STATUS_TABS.map((status) => (
          <TabsContent key={status} value={status} className="mt-6">
            {review.statusFilter === status ? (
              <>
              <TabIntro
                status={status}
                summary={review.summary}
                ignoredKind={review.ignoredKind}
                onIgnoredKindChange={review.setIgnoredKind}
              />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                <div className="min-w-0 lg:col-span-5">
                  <TransactionListPane
                    transactions={review.transactions}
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
                  />
                </div>

                <div className="min-w-0 lg:col-span-7">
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
                    isLoadingSuggestions={suggestionsLoading}
                    isSuggestionsError={review.suggestionsQuery.isError}
                    onRetrySuggestions={() => void review.suggestionsQuery.refetch()}
                    selectedSuggestionIndex={review.selectedSuggestionIndex}
                    onSelectSuggestion={review.selectSuggestion}
                    onToggleSuggestion={review.toggleSuggestion}
                    checks={review.checks}
                    availableAmount={review.availableAmount}
                    manual={review.manual}
                    canConfirm={review.canConfirm}
                    onConfirm={() => void review.handleConfirm()}
                    onIgnore={review.requestIgnore}
                    onRequestUndo={review.requestUndoConfirmation}
                    onRequestAllocationUndo={review.requestAllocationUndo}
                    canUndoTransaction={review.canUndoTransaction}
                    isConfirming={review.isConfirming}
                    isIgnoring={review.isIgnoring}
                    isUndoing={review.isUndoing}
                  />
                  </BankDetailSlot>
                </div>
              </div>
              </>
            ) : null}
          </TabsContent>
        ))}
      </Tabs>

      <BankAccountingSheet open={accountingOpen && canExport} onOpenChange={setAccountingOpen} />

      <BankIgnoreReasonDialog
        open={review.ignoreDialogOpen}
        onOpenChange={review.setIgnoreDialogOpen}
        onSubmit={review.submitIgnore}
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
