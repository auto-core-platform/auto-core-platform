import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { SortingState } from '@tanstack/react-table'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'

import deCommon from '../../../../../locales/de/common.json'
import { registerGermanUiForTests } from '@/test/german-ui'
import { downloadCsv } from '@/lib/csv'
import { DataTable } from './DataTable'
import { DataTableColumnHeader } from './data-table-column-header'
import type { DataTableExportAll } from './data-table-props'

registerGermanUiForTests()

vi.mock('@/lib/csv', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/csv')>()), downloadCsv: vi.fn() }))
vi.mock('sonner', () => ({ toast: { warning: vi.fn(), error: vi.fn() } }))

type Row = { id: string; name: string }
const columns: ColumnDef<Row>[] = [
  { accessorKey: 'name', header: 'Name' },
  { id: 'party', accessorFn: (row) => row.name, header: ({ column }) => <DataTableColumnHeader column={column} title="Kunde" />, cell: ({ row }) => row.original.name },
]
const rowsOf = (from: number, to: number): Row[] => Array.from({ length: to - from + 1 }, (_, i) => ({ id: `r${from + i}`, name: `RE-${from + i}` }))

function tableOf(exportAllRows: DataTableExportAll<Row> | undefined, pageCount: number, sorting: SortingState = []) {
  return (
    <MemoryRouter>
      <DataTable
        columns={columns}
        data={rowsOf(1, 2)}
        pageCount={pageCount}
        columnFilters={[]}
        setColumnFilters={vi.fn()}
        sorting={sorting}
        setSorting={vi.fn()}
        pagination={{ pageIndex: 0, pageSize: 2 }}
        setPagination={vi.fn()}
        exportAllRows={exportAllRows}
      />
    </MemoryRouter>
  )
}

const renderTable = (exportAllRows: DataTableExportAll<Row> | undefined, pageCount: number) => render(tableOf(exportAllRows, pageCount))

const csvLines = () => (vi.mocked(downloadCsv).mock.calls[0]?.[0] ?? '').split(/\r?\n/).filter(Boolean)
const clickExport = () => fireEvent.click(screen.getByRole('button', { name: deCommon.dataTable.exportCsv }))

describe('CSV export of a list with several pages', () => {
  beforeEach(() => vi.clearAllMocks())

  it('exports the rows of all pages, not only the rendered page', async () => {
    renderTable(vi.fn().mockResolvedValue({ rows: rowsOf(1, 5), capped: false }), 3)
    clickExport()
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
    expect(csvLines()).toEqual(['Name;Kunde', 'RE-1;RE-1', 'RE-2;RE-2', 'RE-3;RE-3', 'RE-4;RE-4', 'RE-5;RE-5'])
    expect(toast.warning).not.toHaveBeenCalled()
  })

  it('adds the cap notice to the file and the toast when matches were cut', async () => {
    renderTable(vi.fn().mockResolvedValue({ rows: rowsOf(1, 4), capped: true }), 3)
    clickExport()
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
    const notice = deCommon.dataTable.exportCsvCapped.replace('{{max}}', '2.000')
    expect(csvLines().at(-1)).toContain(notice)
    expect(toast.warning).toHaveBeenCalledWith(notice)
  })

  it('shows an error and downloads nothing when loading the pages fails', async () => {
    renderTable(vi.fn().mockRejectedValue(new Error('boom')), 3)
    clickExport()
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(deCommon.dataTable.exportCsvFailed))
    expect(downloadCsv).not.toHaveBeenCalled()
  })

  it('frees the button and drops the old export when the list changes while it runs (AUT-4023)', async () => {
    let finish: (result: { rows: Row[]; capped: boolean }) => void = () => {}
    const exportAllRows = vi.fn(() => new Promise<{ rows: Row[]; capped: boolean }>((resolve) => (finish = resolve)))
    const { rerender } = renderTable(exportAllRows, 3)
    clickExport()
    expect(screen.getByRole('button', { name: deCommon.dataTable.exportingCsv })).toBeDisabled()

    rerender(tableOf(exportAllRows, 3, [{ id: 'name', desc: false }]))

    expect(screen.getByRole('button', { name: deCommon.dataTable.exportCsv })).toBeEnabled()
    await act(async () => finish({ rows: rowsOf(1, 5), capped: false }))
    expect(downloadCsv).not.toHaveBeenCalled()
  })

  it('keeps exporting the current page when the list has a single page', async () => {
    const exportAllRows = vi.fn()
    renderTable(exportAllRows, 1)
    clickExport()
    await waitFor(() => expect(downloadCsv).toHaveBeenCalledTimes(1))
    expect(exportAllRows).not.toHaveBeenCalled()
    expect(csvLines()).toEqual(['Name;Kunde', 'RE-1;RE-1', 'RE-2;RE-2'])
  })
})
