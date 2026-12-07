import type { LegacyReactTable as Table } from '@tanstack/react-table/legacy'

import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'

type DataTableToolbarSearchProps<TData extends object> = {
  table: Table<TData>
  searchColumn?: string
  placeholder?: string
  hidden?: boolean
}

export function DataTableToolbarSearch<TData extends object>({
  table,
  searchColumn,
  placeholder: customPlaceholder,
  hidden,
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
        className="h-11 md:h-8 md:w-[220px] lg:w-[250px]"
      />
    )
  }

  return (
    <Input
      placeholder={placeholder}
      value={(table.getState().globalFilter as string) ?? ''}
      onChange={(event) => table.setGlobalFilter(event.target.value)}
      className="h-11 md:h-8 md:w-[220px] lg:w-[250px]"
    />
  )
}
