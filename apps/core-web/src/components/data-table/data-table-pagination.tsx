import { createContext, useContext, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { LegacyReactTable as Table } from '@tanstack/react-table/legacy'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

export function getPageSizeChoices(
  pageSizeOptions: readonly number[],
  pageSize: number,
): number[] {
  if (pageSizeOptions.length === 0) return []
  return [...new Set([...pageSizeOptions, pageSize])].sort((a, b) => a - b)
}

const PaginationHiddenContext = createContext(false)

/** Wrap a DataTable of a cursor-loaded list (a "load more" button instead of page numbers) to drop its page footer. */
export function DataTablePaginationHidden({ children }: { children: ReactNode }) {
  return <PaginationHiddenContext.Provider value>{children}</PaginationHiddenContext.Provider>
}

type DataTablePaginationProps<TData extends object> = {
  table: Table<TData>
  pageSizeOptions: readonly number[]
}

export function getPaginationDisplay(pageCount: number, canNextPage: boolean) {
  const hasKnownPages = pageCount > 0
  return {
    totalPages: hasKnownPages ? pageCount : 1,
    canNext: hasKnownPages && canNextPage,
  }
}

export function DataTablePagination<TData extends object>({
  table,
  pageSizeOptions,
}: DataTablePaginationProps<TData>) {
  const { t } = useTranslation('common')
  const pagination = table.getState().pagination
  const pageSizeChoices = getPageSizeChoices(pageSizeOptions, pagination.pageSize)
  const hidden = useContext(PaginationHiddenContext)

  if (hidden) return null

  const { totalPages, canNext } = getPaginationDisplay(
    table.getPageCount(),
    table.getCanNextPage(),
  )

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 py-4">
      {pageSizeChoices.length > 0 ? (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <span>{t('dataTable.rowsPerPage')}</span>
          <Select
            value={String(pagination.pageSize)}
            onValueChange={(value) =>
              table.setPagination({ pageIndex: 0, pageSize: Number(value) })
            }
          >
            <SelectTrigger aria-label={t('dataTable.rowsPerPageAria')} className="h-11 w-[76px] md:h-8">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {pageSizeChoices.map((size) => (
                <SelectItem key={size} value={String(size)}>
                  {size}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className="flex items-center justify-end space-x-2">
        <Button
          variant="outline"
          size="sm"
          className="max-md:h-11 max-sm:border-foreground/60 max-sm:text-foreground"
          onClick={() => table.previousPage()}
          disabled={!table.getCanPreviousPage()}
        >
          {t('dataTable.previous')}
        </Button>
        <div className="flex items-center gap-1 text-sm text-muted-foreground">
          <span>{t('dataTable.page')}</span>
          <span className="font-medium">{pagination.pageIndex + 1}</span>
          <span>{t('dataTable.of')}</span>
          <span className="font-medium">{totalPages}</span>
        </div>
        <Button
          variant="outline"
          size="sm"
          className="max-md:h-11 max-sm:border-foreground/60 max-sm:text-foreground"
          onClick={() => table.nextPage()}
          disabled={!canNext}
        >
          {t('dataTable.next')}
        </Button>
      </div>
    </div>
  )
}
