import { MoreHorizontal } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { TableCell, TableHead } from '@/components/ui/table'
import type { DataTableRowBehaviour } from './data-table-row-behaviour'

/** The "..." row actions menu (44px target): the touch-reachable twin of the right-click context menu. */
export function DataTableRowActions<TData extends object>({
  row,
  rowBehaviour,
}: {
  row: TData
  rowBehaviour?: DataTableRowBehaviour<TData>
}) {
  const { t } = useTranslation('common')
  const actions = rowBehaviour?.getRowContextActions?.(row) ?? []
  if (actions.length === 0) return null
  const name = rowBehaviour?.getRowAccessibleName?.(row)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="size-11 shrink-0" aria-label={name ? t('dataTable.rowActionsFor', { name }) : t('dataTable.rowActions')}>
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.id ?? action.label}
            data-action-id={action.id}
            className={cn('min-h-11', action.destructive && 'text-destructive focus:text-destructive')}
            onSelect={() => action.onClick(row)}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** True when the generic trailing "..." menu applies to this table. */
export function hasRowActionsMenu<TData extends object>(rowBehaviour?: DataTableRowBehaviour<TData>): boolean {
  return Boolean(rowBehaviour?.getRowContextActions) && !rowBehaviour?.hasOwnActionsColumn
}

/** Trailing table cell holding the "..." menu; renders nothing for tables without row actions. */
export function DataTableRowActionsCell<TData extends object>({
  row,
  rowBehaviour,
  enabled,
}: {
  row: TData
  rowBehaviour?: DataTableRowBehaviour<TData>
  enabled: boolean
}) {
  if (!hasRowActionsMenu(rowBehaviour)) return null
  return (
    <TableCell data-column-id="row-actions" className="w-11 p-0 text-right">
      {enabled ? <DataTableRowActions row={row} rowBehaviour={rowBehaviour} /> : null}
    </TableCell>
  )
}

/** Header cell above the "..." column (screen-reader label only). */
export function DataTableRowActionsHead({ show }: { show: boolean }) {
  const { t } = useTranslation('common')
  if (!show) return null
  return (
    <TableHead className="w-11 p-0">
      <span className="sr-only">{t('dataTable.rowActions')}</span>
    </TableHead>
  )
}
