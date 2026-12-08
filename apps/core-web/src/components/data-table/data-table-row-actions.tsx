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
