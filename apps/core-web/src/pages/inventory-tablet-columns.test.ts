import { describe, expect, it } from 'vitest'
import type { LegacyColumnDef as ColumnDef } from '@tanstack/react-table/legacy'
import { withTabletHiddenColumns } from './inventory-tablet-columns'

type Row = { sku: string }
const columns: ColumnDef<Row>[] = ['status', 'quantity_available', 'sku', 'name', 'warehouse_location', 'default_location', 'price'].map(
  (accessorKey) => ({ accessorKey, meta: { label: accessorKey } }) as ColumnDef<Row>,
)

describe('withTabletHiddenColumns', () => {
  it('keeps every column as it is outside tablets', () => {
    expect(withTabletHiddenColumns(columns, false)).toBe(columns)
  })

  it('hides status, available and default location by default on tablets and keeps the rest', () => {
    const hidden = withTabletHiddenColumns(columns, true)
      .filter((column) => (column.meta as { defaultHidden?: boolean }).defaultHidden)
      .map((column) => ('accessorKey' in column ? column.accessorKey : ''))

    expect(hidden).toEqual(['status', 'quantity_available', 'default_location'])
    expect((withTabletHiddenColumns(columns, true)[0].meta as { label: string }).label).toBe('status')
  })
})
