import type { InventoryCount, InventoryCountLine } from '@/api/inventory-counts'
import type { TFunction } from 'i18next'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { formatDateTime } from '@/lib/format'
import { lineDifference, lineDifferenceValue } from './inventory-count-logic'

export type InventoryProtocolLabels = {
  header: readonly string[]
  plus: string
  minus: string
  balance: string
  sources: Record<string, string>
}

/** Quantities are Decimal(10,3): rounding drops float noise like 0.10000000000000009. */
const QUANTITY_SCALE = 3

/** Plain decimal comma without thousands separators, so Excel (de-AT) reads the cell as a number. */
function decimal(value: number | string | null | undefined, digits?: number): string {
  if (value == null || value === '') return ''
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return ''
  return (digits == null ? String(Number(parsed.toFixed(QUANTITY_SCALE))) : parsed.toFixed(digits)).replace('.', ',')
}

/** Last entry of the line: who counted it and when (the entry that stands as the count). */
function lastEntry(line: InventoryCountLine) {
  return [...line.entries].sort((a, b) => a.countedAt.localeCompare(b.countedAt)).at(-1)
}

function lineRow(line: InventoryCountLine, sources: Record<string, string>): string[] {
  const entry = lastEntry(line)
  return [
    line.locationCode,
    line.sku,
    line.itemName,
    decimal(line.expectedQtySnapshot),
    decimal(line.countedQty),
    decimal(lineDifference(line)),
    decimal(line.unitCost, 2),
    decimal(lineDifferenceValue(line), 2),
    line.unitCostSource ? (sources[line.unitCostSource] ?? line.unitCostSource) : '',
    entry?.countedByUserName ?? '',
    entry ? formatDateTime(entry.countedAt) : '',
  ]
}

/** Unit value, difference value and value source: only with `stock.cost.read` (AUT-3137). */
const VALUE_COLUMN_INDEXES: ReadonlySet<number> = new Set([6, 7, 8])
const withoutValueColumns = <T,>(row: readonly T[]): T[] => row.filter((_, index) => !VALUE_COLUMN_INDEXES.has(index))

/** Every line of the count (not one page) plus plus/minus/balance of the valued differences. */
export function buildInventoryProtocolRows(count: Pick<InventoryCount, 'lines'>, labels: InventoryProtocolLabels, showValues = true): string[][] {
  if (!showValues) {
    return [withoutValueColumns(labels.header), ...count.lines.map((line) => withoutValueColumns(lineRow(line, labels.sources)))]
  }
  const values = count.lines.map((line) => lineDifferenceValue(line)).filter((value): value is number => value != null)
  const plus = values.filter((value) => value > 0).reduce((sum, value) => sum + value, 0)
  const minus = values.filter((value) => value < 0).reduce((sum, value) => sum + value, 0)
  const total = (label: string, amount: number) => ['', '', label, '', '', '', '', decimal(amount, 2), '', '', '']
  return [
    [...labels.header],
    ...count.lines.map((line) => lineRow(line, labels.sources)),
    total(labels.plus, plus),
    total(labels.minus, minus),
    total(labels.balance, plus + minus),
  ]
}

export function inventoryProtocolFileName(count: Pick<InventoryCount, 'countNumber' | 'effectiveDate'>): string {
  return `inventur-${count.countNumber}-${count.effectiveDate.slice(0, 10)}.csv`
}

const CSV_COLUMNS = ['location', 'sku', 'item', 'expected', 'counted', 'difference', 'unitValue', 'differenceValue', 'source', 'counter', 'countedAt'] as const

/** Downloads the count report (all lines, de-AT CSV) named after the count number and effective date. */
export function exportInventoryProtocol(count: InventoryCount, t: TFunction<'inventory'>, showValues: boolean): void {
  const label = (key: (typeof CSV_COLUMNS)[number] | 'plus' | 'minus' | 'balance') => t(`inventoryCounts.export.csv.${key}`)
  const rows = buildInventoryProtocolRows(count, {
    header: CSV_COLUMNS.map(label),
    plus: label('plus'),
    minus: label('minus'),
    balance: label('balance'),
    sources: { AVG: t('inventoryCounts.detail.valueSource.AVG'), LAST_EK: t('inventoryCounts.detail.valueSource.LAST_EK'), MANUAL: t('inventoryCounts.detail.valueSource.MANUAL') },
  }, showValues)
  downloadCsv(serializeCsv(rows), inventoryProtocolFileName(count))
}
