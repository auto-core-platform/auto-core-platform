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

/** One CSV column of a multi-line cell: `header` is its title, `id` matches the `data-csv-part` element in the cell. */
export type DataTableCsvPart = { id: string; header: string }

type DataTableColumnMeta = {
  /** Plain-text column name (Columns menu, CSV header, label of a phone-card field). */
  label?: string
  defaultHidden?: boolean
  /** Stays in the CSV export while the user has hidden the column in the table. */
  alwaysExport?: boolean
  /**
   * `'date'`: the CSV holds the `<time dateTime="YYYY-MM-DD">` of the cell as `DD.MM.YYYY`, which Excel (de) reads as a date,
   * instead of the displayed text. Falls back to the displayed text when the cell has no such element.
   *
   * `{ parts }`: a cell with several lines (name and slug) exports one CSV column per part, each read from the
   * element marked `data-csv-part="<id>"` in the cell, instead of gluing all lines into one text.
   * A `data-csv-value` on that element is exported instead of its text (plain date or number for Excel).
   */
  csv?: 'date' | { parts: readonly DataTableCsvPart[] }
  /** Slot of this column in the phone list mode (below md). Unannotated lists fall back to their first two data columns. */
  mobile?: DataTableMobileRole
  /** An `additional` phone-card field that reads on its own: it takes the full width and its label is for screen readers only. */
  mobileWide?: boolean
  /** Adds a filter control to the toolbar. The value is a string, so it survives the URL round trip. */
  filter?: DataTableFilterMeta
  /** Right-aligned with tabular figures. */
  numeric?: boolean
  /**
   * Starts hidden from 768 to 1023 px (tablets), but only in a local, per-table state that is not written to `?cols=`,
   * so a shared link or saved view means the same on every width. The column menu can still show the column.
   */
  hideOnTablet?: boolean
  /**
   * Hidden by CSS below 1536 px (2xl) so wide tables fit. Pure presentation: the column keeps its `?cols=` meaning,
   * stays in the CSV, so links and saved views mean the same on every width. The column menu cannot show it below 2xl.
   */
  hideBelow2xl?: boolean
  /** Not a table column from md up: another cell shows the value there. The phone list and the column menu keep it. */
  listOnly?: boolean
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
  return cn(meta.numeric && 'text-right [&>div]:justify-end', meta.hideBelow2xl && 'max-2xl:hidden', meta.listOnly && 'md:hidden') || undefined
}

export function getDataTableCellClassName(columnDef: { meta?: unknown }, clickable: boolean): string | undefined {
  const meta = getDataTableColumnMeta(columnDef)
  return cn(clickable && 'cursor-pointer', meta.numeric && 'text-right tabular-nums', meta.hideBelow2xl && 'max-2xl:hidden', meta.listOnly && 'md:hidden') || undefined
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
