import type { TFunction } from 'i18next'
import type { InventoryValueReport } from '@/api/inventory-value'
import { csvDecimal, serializeCsv } from '@/lib/csv'

/** The report as CSV: numbers without unit and thousands separator, so a spreadsheet can add them up. */
export function buildInventoryValueCsv(report: InventoryValueReport, t: TFunction<'inventory'>): string {
  const late = report.lateCountDifferences
  const total = (label: string, value: string, quantity = '') => ['', label, '', csvDecimal(quantity), '', csvDecimal(value), '']
  return serializeCsv([
    [
      t('value.columns.sku'),
      t('value.columns.item'),
      t('value.columns.unit'),
      t('value.columns.quantity'),
      t('value.columns.averageUnitCost'),
      t('value.columns.value'),
      t('value.columns.stockQuantity'),
    ],
    ...report.rows.map((row) => [
      row.sku,
      row.name,
      row.unit,
      csvDecimal(row.quantity),
      csvDecimal(row.averageUnitCost),
      csvDecimal(row.value),
      csvDecimal(row.stockQuantity),
    ]),
    total(late ? t('value.totalWithoutLate') : t('value.total'), report.totalValue),
    ...(late
      ? [total(t('value.late'), late.value, late.quantity), total(t('value.totalWithLate'), report.totalValueWithLate)]
      : []),
  ])
}
