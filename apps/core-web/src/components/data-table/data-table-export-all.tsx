import { getCoreRowModel, useLegacyTable as useReactTable } from '@tanstack/react-table/legacy'
import type { LegacyReactTable as Table } from '@tanstack/react-table/legacy'
import { Download, Loader2 } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { Button } from '@/components/ui/button'
import { formatNumber } from '@/lib/format'
import { INFINITE_LIST_ROW_CAP } from '@/lib/infinite-list-query'
import { copyDataTableColumnTitles } from './data-table-column-header'
import { getDataTableExportColumns } from './data-table-csv'
import { flushHiddenCsvExport, HiddenCsvExportTable } from './data-table-csv-render'
import type { DataTableExportAll } from './data-table-props'

type AllRowsExport<TData extends object> = { rows: TData[]; capped: boolean }

type ExporterProps<TData extends object> = {
  table: Table<TData>
  exported: AllRowsExport<TData>
  csvFileName: string | undefined
  saveViewTitle: string | undefined
  capNotice: string
  onDone: () => void
}

/** Renders the fetched rows of all pages once in a hidden table with the visible columns, writes the CSV and ends. */
function AllRowsCsvExporter<TData extends object>({ table, exported, csvFileName, saveViewTitle, capNotice, onDone }: ExporterProps<TData>) {
  const exportTable = useReactTable({
    data: exported.rows,
    columns: table.options.columns,
    meta: table.options.meta,
    state: { columnVisibility: table.getState().columnVisibility },
    getRowId: (row, index) => {
      const id = (row as { id?: unknown }).id
      return typeof id === 'string' && id.length > 0 ? id : String(index)
    },
    getCoreRowModel: getCoreRowModel(),
  })
  const tableRef = useRef<HTMLTableElement | null>(null)
  const flushed = useRef(false)

  useLayoutEffect(() => {
    const element = tableRef.current
    if (!element || flushed.current) return
    flushed.current = true
    copyDataTableColumnTitles(table, exportTable)
    flushHiddenCsvExport({ table: exportTable, exportTable: element, capped: exported.capped, csvFileName, saveViewTitle, capNotice })
    onDone()
  }, [table, exportTable, exported.capped, csvFileName, saveViewTitle, capNotice, onDone])

  return <HiddenCsvExportTable table={exportTable} tableRef={tableRef} />
}

/**
 * CSV button of a server-paged list with several pages (AUT-1303): exports every page up to the row cap
 * instead of the rendered one. Single-page lists keep the regular button.
 */
export function AllPagesCsvButton<TData extends object>({
  table,
  exportAllRows,
  csvFileName,
  saveViewTitle,
  isLoading,
  enableMobileCsvExport,
}: {
  table: Table<TData>
  exportAllRows: DataTableExportAll<TData>
  csvFileName: string | undefined
  saveViewTitle: string | undefined
  isLoading: boolean
  enableMobileCsvExport?: boolean
}) {
  const { t } = useTranslation('common')
  const [isExporting, setIsExporting] = useState(false)
  const [exported, setExported] = useState<AllRowsExport<TData> | null>(null)
  const maxLabel = formatNumber(INFINITE_LIST_ROW_CAP)
  const Icon = isExporting ? Loader2 : Download

  // A result that arrives after the button left or the filters changed belongs to a list the user no longer sees.
  const session = useRef(0)
  const exportKey = JSON.stringify([table.getState().columnFilters, table.getState().globalFilter, table.getState().sorting, exportAllRows])
  useEffect(() => {
    // The dropped export never reaches its `finally`, so the button is freed here (AUT-4023).
    setIsExporting(false)
    setExported(null)
    const current = session
    return () => {
      current.current += 1
    }
  }, [exportKey])

  const start = () => {
    const mine = ++session.current
    const isCurrent = () => session.current === mine
    setIsExporting(true)
    exportAllRows(INFINITE_LIST_ROW_CAP)
      .then((result) => isCurrent() && setExported(result))
      .catch(() => isCurrent() && toast.error(t('dataTable.exportCsvFailed')))
      .finally(() => isCurrent() && setIsExporting(false))
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={enableMobileCsvExport ? 'h-11 md:h-8' : 'h-8 max-md:hidden'}
        title={t('dataTable.exportCsvTitleInfinite', { max: maxLabel })}
        disabled={isLoading || isExporting || getDataTableExportColumns(table).length === 0}
        onClick={start}
      >
        <Icon className={isExporting ? 'mr-2 h-4 w-4 animate-spin' : 'mr-2 h-4 w-4'} />
        {isExporting ? t('dataTable.exportingCsv') : t('dataTable.exportCsv')}
      </Button>
      {exported ? (
        <AllRowsCsvExporter
          table={table}
          exported={exported}
          csvFileName={csvFileName}
          saveViewTitle={saveViewTitle}
          capNotice={t('dataTable.exportCsvCapped', { max: maxLabel })}
          onDone={() => setExported(null)}
        />
      ) : null}
    </>
  )
}
