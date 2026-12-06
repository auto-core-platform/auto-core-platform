import { flexRender } from '@tanstack/react-table'
import type { LegacyReactTable as Table } from '@tanstack/react-table/legacy'
import { toast } from 'sonner'

import { downloadCsv } from '@/lib/csv'
import { INFINITE_LIST_ROW_CAP } from '@/lib/infinite-list-query'
import { buildDataTableCsvFromDom, getDataTableCsvFileName, getDataTableExportColumns } from './data-table-csv'

export function HiddenCsvExportTable<TData extends object>({
  table,
  tableRef,
}: {
  table: Table<TData>
  tableRef: React.RefObject<HTMLTableElement | null>
}) {
  const columns = getDataTableExportColumns(table)
  const columnIds = new Set(columns.map((column) => column.id))
  const rows = table.getRowModel().rows.slice(0, INFINITE_LIST_ROW_CAP)

  return (
    <table ref={tableRef} className="sr-only" aria-hidden="true">
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} data-table-row="true">
            {row
              .getVisibleCells()
              .filter((cell) => columnIds.has(cell.column.id))
              .map((cell) => (
                <td key={cell.id} data-column-id={cell.column.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

export function flushHiddenCsvExport<TData extends object>({
  table,
  exportTable,
  capped,
  csvFileName,
  saveViewTitle,
  capNotice,
}: {
  table: Table<TData>
  exportTable: HTMLTableElement
  capped: boolean
  csvFileName: string | undefined
  saveViewTitle: string | undefined
  capNotice: string
}) {
  const columns = getDataTableExportColumns(table)
  const renderedRows = Array.from(exportTable.querySelectorAll('tbody tr[data-table-row]'))
  const csv = buildDataTableCsvFromDom(columns, renderedRows, capped ? capNotice : undefined)
  if (csv) downloadCsv(csv, getDataTableCsvFileName(csvFileName, saveViewTitle))
  if (capped) toast.warning(capNotice)
}

