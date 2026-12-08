import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { useIsTabletViewport } from '@/hooks/use-mobile'

/** Columns that start hidden on tablets (768 to 1023 px), so part, description, storage location and price fit. They stay in the column menu. */
const TABLET_HIDDEN_COLUMNS: ReadonlySet<string> = new Set(['status', 'quantity_available', 'default_location'])

export function withTabletHiddenColumns<TData extends object>(columns: ColumnDef<TData>[], tablet: boolean): ColumnDef<TData>[] {
  if (!tablet) return columns
  return columns.map((column) =>
    'accessorKey' in column && TABLET_HIDDEN_COLUMNS.has(String(column.accessorKey))
      ? { ...column, meta: { ...(column.meta as object | undefined), defaultHidden: true } }
      : column,
  )
}

export function useTabletColumns<TData extends object>(columns: ColumnDef<TData>[]): ColumnDef<TData>[] {
  return withTabletHiddenColumns(columns, useIsTabletViewport())
}
