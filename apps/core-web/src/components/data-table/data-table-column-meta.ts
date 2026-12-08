import { cn } from '@/lib/utils'

export type DataTableFilterMeta =
  | {
      type: 'faceted'
      title: string
      /** `count` is shown next to the option when the server can supply it. */
      options: { value: string; label: string; count?: number }[]
    }
  | { type: 'dateRange'; title: string }

export type DataTableMobileRole = 'title' | 'subtitle' | 'status' | 'trailing' | 'details' | 'additional' | 'hidden'

export type DataTableMobileSlots = Partial<Record<Exclude<DataTableMobileRole, 'hidden' | 'additional'>, string>>

type DataTableColumnMeta = {
  defaultHidden?: boolean
  /** Stays in the CSV export while the user has hidden the column in the table. */
  alwaysExport?: boolean
  /** Slot of this column in the phone list mode (below md). Unannotated lists fall back to their first two data columns. */
  mobile?: DataTableMobileRole
  /** Adds a filter control to the toolbar. The value is a string, so it survives the URL round trip. */
  filter?: DataTableFilterMeta
  /** Right-aligned with tabular figures. */
  numeric?: boolean
  /** Hidden in the table from 768 to 1023 px (tablets) by CSS only, so `?cols=` keeps the same meaning on every width. The column menu is not affected. */
  hideOnTablet?: boolean
}

export function getDataTableColumnMeta(columnDef: { meta?: unknown }): DataTableColumnMeta {
  return (columnDef.meta as DataTableColumnMeta | undefined) ?? {}
}

/** Filter values are comma-joined strings: `a,b` for a facet, `2026-01-01,2026-01-31` for a date range. */
export function splitFilterValue(value: unknown): string[] {
  return typeof value === 'string' && value ? value.split(',') : []
}

export function getDataTableHeadClassName(columnDef: { meta?: unknown }): string | undefined {
  const meta = getDataTableColumnMeta(columnDef)
  return cn(meta.numeric && 'text-right [&>div]:justify-end', meta.hideOnTablet && 'md:max-lg:hidden') || undefined
}

export function getDataTableCellClassName(columnDef: { meta?: unknown }, clickable: boolean): string | undefined {
  return cn(clickable && 'cursor-pointer', getDataTableColumnMeta(columnDef).numeric && 'text-right tabular-nums', getDataTableColumnMeta(columnDef).hideOnTablet && 'md:max-lg:hidden') || undefined
}

/** Maps column ids to list-mode slots: the first column per `meta.mobile` role wins; without any role the first two data columns become title and subtitle. */
export function getDataTableMobileSlots(
  columns: { id: string; accessorFn?: unknown; columnDef: { meta?: unknown } }[],
): DataTableMobileSlots {
  const candidates = columns.filter(
    (column) => column.id !== 'select' && !['hidden', 'additional'].includes(getDataTableColumnMeta(column.columnDef).mobile ?? ''),
  )
  const slots: DataTableMobileSlots = {}
  for (const column of candidates) {
    const role = getDataTableColumnMeta(column.columnDef).mobile
    if (role && role !== 'hidden' && role !== 'additional') slots[role] ??= column.id
  }

  const used = new Set(Object.values(slots))
  const dataColumns = candidates.filter((column) => column.accessorFn !== undefined && !used.has(column.id))
  slots.title ??= dataColumns.shift()?.id
  if (used.size === 0) slots.subtitle ??= dataColumns.shift()?.id
  return slots
}
