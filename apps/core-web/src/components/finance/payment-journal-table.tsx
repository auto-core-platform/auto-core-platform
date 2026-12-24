import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { PAYMENT_JOURNAL_PAGE_LIMIT, usePaymentJournalRows } from '@/api/payment-journal'
import { DataTable } from '@/components/data-table/DataTable'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { hasPaymentJournalFilter, type PaymentJournalFilter } from '@/lib/payment-journal-filter'
import { paymentJournalColumns } from './payment-journal-columns'

export function PaymentJournalTable({ filter, totalCount }: { filter: PaymentJournalFilter; totalCount: number | undefined }) {
  const { t } = useTranslation('finance')
  const tableState = useDataTableQuery({ defaultPageSize: PAYMENT_JOURNAL_PAGE_LIMIT })
  const { query, rows, queryKey } = usePaymentJournalRows(filter)
  const columns = useMemo(() => paymentJournalColumns(t), [t])
  return (
    <DataTable
      columns={columns}
      data={rows}
      isLoading={query.isPending}
      isFetching={query.isFetching}
      isPlaceholderData={query.isPlaceholderData}
      isError={query.isError && !query.isFetchNextPageError}
      onRetry={() => void query.refetch()}
      hasUsableData={rows.length > 0}
      infinite={{
        queryKey,
        hasNextPage: query.hasNextPage,
        isFetchingNextPage: query.isFetchingNextPage,
        isFetchNextPageError: query.isFetchNextPageError,
        fetchNextPage: query.fetchNextPage,
        totalCount: totalCount === undefined ? undefined : { count: totalCount, isCapped: false },
      }}
      saveViewTitle={t('paymentJournal.saveViewTitle')}
      enableCsvExport={false}
      hideSearch
      emptyStateMessage={hasPaymentJournalFilter(filter) ? t('paymentJournal.emptyFiltered') : t('paymentJournal.empty')}
      {...tableState}
    />
  )
}
