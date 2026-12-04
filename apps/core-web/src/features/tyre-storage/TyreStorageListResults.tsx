import type { ComponentProps } from 'react'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'

import type { TyreSet } from '@/api/tyre-storage'
import { DataTable } from '@/components/data-table/DataTable'

import { TyreDueGroups } from './TyreDueGroups'
import type { TyreStorageListViewMode } from './tyre-storage-list-constants'

type TableState = Omit<
  ComponentProps<typeof DataTable<TyreSet>>,
  'columns' | 'data' | 'isLoading' | 'rowBehaviour' | 'pageCount' | 'pageSizeOptions' | 'enableCsvExport'
>

type Props = {
  viewMode: TyreStorageListViewMode
  rows: TyreSet[]
  isLoading: boolean
  columns: ColumnDef<TyreSet>[]
  tableState: TableState
  pageCount: number | undefined
  pageSizeOptions: number[] | undefined
  onOpenRow: (row: TyreSet) => void
}

/** Due view shows day groups; the full list stays a paged table. */
export function TyreStorageListResults(props: Props) {
  if (props.viewMode === 'due') {
    return <TyreDueGroups rows={props.rows} now={new Date()} isLoading={props.isLoading} />
  }
  return (
    <DataTable
      columns={props.columns}
      data={props.rows}
      isLoading={props.isLoading}
      rowBehaviour={{ onRowClick: props.onOpenRow }}
      {...props.tableState}
      pageCount={props.pageCount}
      pageSizeOptions={props.pageSizeOptions}
      enableCsvExport={false}
    />
  )
}
