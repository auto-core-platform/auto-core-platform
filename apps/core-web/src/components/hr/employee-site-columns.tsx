import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import type { TFunction } from 'i18next'

import type { Employee } from '@/api/employees'
import { DataTableColumnHeader } from '@/components/data-table/data-table-column-header'

/** The Standort column, or none. */
export function employeeSiteColumns(show: boolean, t: TFunction<['hr', 'common']>): ColumnDef<Employee>[] {
  if (!show) return []
  return [
    {
      accessorKey: 'homeSiteName',
      header: ({ column }) => <DataTableColumnHeader column={column} title={t('employees.columns.site')} compact />,
      cell: ({ row }) => <span>{row.original.homeSiteName ?? t('employees.notSet')}</span>,
    },
  ]
}
