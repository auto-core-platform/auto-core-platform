import type { ReactNode } from 'react'

import type { DataTableRowContextAction } from './data-table-context-menu'

/** Row interaction bundle for {@link DataTable} (click, prefetch, detail link, context menu). */
export type DataTableRowBehaviour<TData extends object> = {
  onRowClick?: (row: TData) => void
  /** Prefetch row detail on pointer enter or keyboard focus (not touch scroll). */
  onRowPrefetch?: (row: TData) => void
  /** Marks the row as the current selection (`aria-selected`, highlighted) while a detail for it is shown. */
  isRowSelected?: (row: TData) => boolean
  getRowHref?: (row: TData) => string | undefined
  getRowAccessibleName?: (row: TData) => string
  /** The table renders its own visible actions column; skip the generic trailing "..." menu (right-click stays). */
  hasOwnActionsColumn?: boolean
  getRowContextActions?: (row: TData) => DataTableRowContextAction<TData>[]
  /** Content shown below an expanded row, across all columns (phone: below the card); `null` while collapsed. Offset lists only: virtualized rows are not re-measured. */
  renderRowDetail?: (row: TData) => ReactNode
}

/** `aria-selected` and highlight state of a row; empty unless the table marks a current selection. */
export function getRowSelectionProps<TData extends object>(
  rowBehaviour: DataTableRowBehaviour<TData> | undefined,
  row: TData,
  checked: boolean,
) {
  const current = rowBehaviour?.isRowSelected ? Boolean(rowBehaviour.isRowSelected(row)) : undefined
  return {
    'aria-selected': current,
    'data-state': checked || current ? ('selected' as const) : undefined,
  }
}

/** Phone list rows are list items: they mark the selection with `aria-current` (`aria-selected` is not allowed there). */
export function getListRowSelectionProps<TData extends object>(
  rowBehaviour: DataTableRowBehaviour<TData> | undefined,
  row: TData,
) {
  const current = Boolean(rowBehaviour?.isRowSelected?.(row))
  return {
    'aria-current': current ? ('true' as const) : undefined,
    'data-state': current ? ('selected' as const) : undefined,
  }
}
