import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'

import { useWorkshopEstimateListState } from '@/api/workshop-estimate-list'
import { useAccess } from '@/access/use-access'
import { DASHBOARD_WIDGET_SOURCE_ESTIMATES } from '@/features/dashboard-widgets/sources'
import { DataTable } from '@/components/data-table/DataTable'
import { DataTablePaginationHidden } from '@/components/data-table/data-table-pagination'
import { PageHeader } from '@/components/layout/PageHeader'
import { NewEstimateDialog } from '@/components/workshop/NewEstimateDialog'
import { WorkshopEstimateListFilters } from '@/components/workshop/WorkshopEstimateListFilters'
import { EstimateListLoadError, EstimateListLoadMore } from '@/components/workshop/WorkshopEstimateListStatus'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createEstimateListActions } from '@/features/actions/estimate-row-actions'
import {
  parseEstimateListView,
  writeEstimateListView,
  type EstimateListView,
} from '@/features/workshop/workshop-estimate-list-filters'
import { useDataTableQuery } from '@/hooks/useDataTableQuery'
import { createEstimateListColumns } from './estimate-list-columns'
import { useEstimateDraftActions } from './useEstimateDraftActions'
import { useEstimateFollowUp } from './useEstimateFollowUp'
import { useEstimateListRowBehaviour } from './useEstimateListRowBehaviour'
import { useNewEstimateDialog } from './useNewEstimateDialog'

export default function WorkshopEstimateList() {
  const { t } = useTranslation('workshop')
  const [searchParams, setSearchParams] = useSearchParams()
  const view = useMemo(() => parseEstimateListView(searchParams), [searchParams])
  const updateView = useCallback(
    (patch: Partial<EstimateListView>) =>
      setSearchParams((prev) => writeEstimateListView(prev, { ...parseEstimateListView(prev), ...patch }), {
        replace: true,
      }),
    [setSearchParams],
  )

  const { queryParams, ...tableState } = useDataTableQuery({
    defaultPageSize: 25,
  })
  const list = useWorkshopEstimateListState(view, queryParams)
  const { canFollowUp, openFollowUp, dialog: followUpDialog } = useEstimateFollowUp()
  const drafts = useEstimateDraftActions()
  const rowBehaviour = useEstimateListRowBehaviour(list.rows, {
    onFollowUp: openFollowUp,
    onDiscard: drafts.openDiscard,
    onCopy: drafts.openCopy,
  })
  const hideStatusColumn = view.showOlder || view.deviating || view.statuses.length === 1
  const access = useAccess()
  const newEstimate = useNewEstimateDialog()
  const columns = useMemo(
    () =>
      createEstimateListColumns(t, {
        hideStatusColumn,
        showDeviationOnTablet: view.deviating,
        canFollowUp,
        onFollowUp: openFollowUp,
      }),
    [hideStatusColumn, view.deviating, canFollowUp, openFollowUp, t],
  )

  return (
    <>
      <PageHeader
        title={t('estimateList.title')}
        actions={
          <RegistryActionButton
            className="max-sm:min-h-11"
            action={createEstimateListActions(t).create}
            record={{}}
            runContext={{ openCreate: newEstimate.openEmpty }}
            access={access}
          />
        }
      />
      <NewEstimateDialog open={newEstimate.open} onOpenChange={newEstimate.onOpenChange} prefill={newEstimate.prefill} />
      <div className="space-y-4">
        <WorkshopEstimateListFilters view={view} onChange={updateView} />
        <EstimateListBody
          list={list}
          columns={columns}
          searchPlaceholder={t('estimateList.searchPlaceholder')}
          emptyMessage={t('estimateList.empty')}
          hasPartialFilter={Boolean(queryParams.search || queryParams.sortField)}
          rowBehaviour={rowBehaviour}
          tableState={tableState}
        />
      </div>
      {followUpDialog}
      {drafts.dialogs}
    </>
  )
}

function EstimateListBody({
  list,
  columns,
  searchPlaceholder,
  emptyMessage,
  hasPartialFilter,
  rowBehaviour,
  tableState,
}: {
  list: ReturnType<typeof useWorkshopEstimateListState>
  columns: ReturnType<typeof createEstimateListColumns>
  searchPlaceholder: string
  emptyMessage: string
  hasPartialFilter: boolean
  rowBehaviour: ReturnType<typeof useEstimateListRowBehaviour>
  tableState: Omit<ReturnType<typeof useDataTableQuery>, 'queryParams'>
}) {
  const table = (
    <DataTable
      columns={columns}
      data={list.rows}
      dashboardSource={DASHBOARD_WIDGET_SOURCE_ESTIMATES}
      {...(list.infinite ? list.tableProps : { isLoading: list.isLoading })}
      enableCsvExport={false}
      searchPlaceholder={searchPlaceholder}
      emptyState={list.isError ? undefined : { message: emptyMessage }}
      rowBehaviour={rowBehaviour}
      {...tableState}
    />
  )

  if (list.infinite) {
    return table
  }

  return (
    <>
      {list.isError ? <EstimateListLoadError error={list.error} /> : null}
      <DataTablePaginationHidden>{table}</DataTablePaginationHidden>
      {list.hasNextPage ? (
        <EstimateListLoadMore
          isLoading={list.isFetchingNextPage}
          isPartialView={hasPartialFilter}
          onLoadMore={() => void list.fetchNextPage()}
        />
      ) : null}
    </>
  )
}
