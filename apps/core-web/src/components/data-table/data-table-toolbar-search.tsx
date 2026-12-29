import type { LegacyReactTable as Table } from '@tanstack/react-table/legacy'

import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'

type DataTableToolbarSearchProps<TData extends object> = {
  table: Table<TData>
  searchColumn?: string
  placeholder?: string
  hidden?: boolean
  className?: string
}

export function DataTableToolbarSearch<TData extends object>({
  table,
  searchColumn,
  placeholder: customPlaceholder,
  hidden,
  className,
}: DataTableToolbarSearchProps<TData>) {
  const { t } = useTranslation('common')
  const placeholder = customPlaceholder ?? t('dataTable.filterPlaceholder')
  if (hidden) return null
  if (searchColumn) {
    return (
      <Input
        placeholder={placeholder}
        value={(table.getColumn(searchColumn)?.getFilterValue() as string) ?? ''}
        onChange={(event) => table.getColumn(searchColumn)?.setFilterValue(event.target.value)}
        className={cn('h-11 md:h-8 md:w-[320px] max-w-full', className)}
      />
    )
  }

  return (
    <Input
      placeholder={placeholder}
      value={(table.getState().globalFilter as string) ?? ''}
      onChange={(event) => table.setGlobalFilter(event.target.value)}
      className={cn('h-11 md:h-8 md:w-[320px] max-w-full', className)}
    />
  )
}
