import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { DataTable } from '@/components/data-table/DataTable'
import { fetchAllAccountingExportReadinessRows } from '@/api/useAccountingExportReadiness'
import type { useReadinessColumns } from './accounting-export-readiness-columns'
import { ReadinessNotices, ReadinessSummary, ReasonChips } from './accounting-export-readiness-parts'
import type { useAccountingExportReadinessState } from './useAccountingExportReadinessState'

type ReadinessResultsProps = {
  state: ReturnType<typeof useAccountingExportReadinessState>
  columns: ReturnType<typeof useReadinessColumns>
}

/** Summary, reason chips and document table for the loaded readiness response. */
export function ReadinessResults({ state, columns }: ReadinessResultsProps) {
  const { t } = useTranslation('finance')
  const navigate = useNavigate()
  const { readiness, filters, resetToFirstPage } = state
  const response = readiness.data
  const exportAllRows = filters ? (cap: number) => fetchAllAccountingExportReadinessRows(filters, cap) : undefined

  return (
    <>
      <ReadinessSummary response={response} />
      <ReasonChips
        reasons={response?.summary.reasons ?? []}
        selectedReason={state.reason}
        onToggle={(next) => {
          state.setReason(next)
          resetToFirstPage()
        }}
      />
      <ReadinessNotices response={response} />

      <DataTable
        columns={columns}
        data={response?.data ?? []}
        pageCount={response?.meta.pageCount ?? 1}
        isLoading={readiness.isLoading}
        exportAllRows={exportAllRows}
        searchPlaceholder={t('accountingExportReadiness.searchPlaceholder')}
        emptyStateMessage={t('accountingExportReadiness.emptyState')}
        rowBehaviour={{ onRowClick: (row) => navigate(row.href) }}
        {...state.tableState}
        setPagination={state.setPagination}
        setGlobalFilter={state.changeSearch}
      />
    </>
  )
}
