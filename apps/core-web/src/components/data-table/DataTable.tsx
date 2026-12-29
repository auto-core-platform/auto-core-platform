import { useMemo } from 'react'
import { useInRouterContext } from 'react-router-dom'
import { useDataTableUrl, type DataTableUrl } from '@/hooks/use-data-table-url'
import { DataTableSuggestionContext } from './data-table-suggestions'
import { DataTableSurface } from './data-table-surface'
import type { DataTableCoreProps } from './data-table-props'
import { useDataTableViewModel } from './use-data-table-view-model'

export type DataTableProps<TData extends object> = DataTableCoreProps<TData>

export function DataTable<TData extends object>(props: DataTableProps<TData>) {
  const inRouter = useInRouterContext()
  return inRouter ? <RoutedDataTable {...props} /> : <DataTableContent props={props} />
}

function RoutedDataTable<TData extends object>(props: DataTableProps<TData>) {
  const url = useDataTableUrl()
  return <DataTableContent props={props} url={url} />
}

function DataTableContent<TData extends object>({ props, url }: { props: DataTableProps<TData>; url?: DataTableUrl }) {
  const viewModel = useDataTableViewModel(props, url)
  const { suggestionType, suggestionsApplySearch: applyAsSearch, searchColumn } = props
  const suggestionConfig = useMemo(
    () => ({ type: suggestionType, searchColumn, applyAsSearch }),
    [suggestionType, searchColumn, applyAsSearch],
  )
  return (
    <DataTableSuggestionContext.Provider value={suggestionConfig}>
    <DataTableSurface
      {...viewModel}
      searchColumn={props.searchColumn}
      hideSearch={props.hideSearch}
      searchPlaceholder={props.searchPlaceholder}
      saveViewTitle={props.saveViewTitle}
      dashboardSource={props.dashboardSource}
      enableCsvExport={props.enableCsvExport}
      csvFileName={props.csvFileName}
      enableMobileCsvExport={props.enableMobileCsvExport}
      exportAllRows={props.exportAllRows}
      toolbarFilters={props.toolbarFilters}
      toolbarMarks={props.toolbarMarks}
      actionsInMenu={props.actionsInMenu}
      emptyState={props.emptyState}
      onRetry={props.onRetry}
      onScopeRefresh={props.onScopeRefresh}
      resultCount={props.resultCount}
    />
    </DataTableSuggestionContext.Provider>
  )
}
