import { DataTableSurfaceMain } from './data-table-surface-main'
import { DataTableDensityContext } from './data-table-density-toggle'
import { DataTableRefreshIndicator } from './data-table-states'
import { DataTableToolbar } from './data-table-toolbar'
import type { DataTableViewModel } from './use-data-table-view-model'
import type { DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'
import type { DataTableEmptyState } from './data-table-states'
import type { DataTableExportAll } from './data-table-props'

type DataTableSurfaceExtras<TData extends object> = {
  searchColumn?: string
  hideSearch?: boolean
  searchPlaceholder?: string
  saveViewTitle?: string
  dashboardSource?: DashboardWidgetTableSource
  enableCsvExport?: boolean
  csvFileName?: string
  enableMobileCsvExport?: boolean
  exportAllRows?: DataTableExportAll<TData>
  toolbarFilters?: React.ReactNode
  toolbarMarks?: React.ReactNode
  actionsInMenu?: boolean
  emptyState?: DataTableEmptyState
  onRetry?: () => void
  onScopeRefresh?: () => Promise<void>
  resultCount?: number
}

export type DataTableSurfaceProps<TData extends object> = DataTableViewModel<TData> & DataTableSurfaceExtras<TData>

export function DataTableSurface<TData extends object>({
  searchColumn,
  hideSearch,
  searchPlaceholder,
  saveViewTitle,
  dashboardSource,
  enableCsvExport,
  csvFileName,
  enableMobileCsvExport,
  exportAllRows,
  toolbarFilters,
  toolbarMarks,
  actionsInMenu,
  emptyState,
  onRetry,
  onScopeRefresh,
  resultCount,
  ...mainProps
}: DataTableSurfaceProps<TData>) {
  const { table, presentation, rootRef, getLayoutHref } = mainProps

  return (
    <div className="space-y-4" ref={rootRef}>
      <DataTableDensityContext.Provider value={{ density: mainProps.density, setDensity: mainProps.setDensity }}>
        <DataTableToolbar
          table={table}
          searchColumn={searchColumn}
          hideSearch={hideSearch}
          placeholder={searchPlaceholder}
          saveViewTitle={saveViewTitle}
          getLayoutHref={getLayoutHref}
          dashboardSource={dashboardSource}
          enableCsvExport={enableCsvExport}
          csvFileName={csvFileName}
          enableMobileCsvExport={enableMobileCsvExport}
          exportAllRows={exportAllRows}
          toolbarFilters={toolbarFilters}
          toolbarMarks={toolbarMarks}
          actionsInMenu={actionsInMenu}
          getRoot={() => rootRef.current}
          isLoading={presentation.showFirstLoadSkeleton}
          infiniteView={mainProps.infiniteView}
          refreshIndicator={<DataTableRefreshIndicator visible={presentation.showRefreshIndicator} />}
        />
      </DataTableDensityContext.Provider>
      <DataTableSurfaceMain {...mainProps} emptyState={emptyState} onRetry={onRetry} onScopeRefresh={onScopeRefresh} resultCount={resultCount} />
    </div>
  )
}
