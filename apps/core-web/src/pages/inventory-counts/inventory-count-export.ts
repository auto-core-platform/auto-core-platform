import type { InventoryCountProtocol, InventoryCountProtocolLine } from '@/api/inventory-counts'
import type { TFunction } from 'i18next'
import { downloadCsv, serializeCsv } from '@/lib/csv'
import { formatDateTime, formatIsoDateOnly } from '@/lib/format'

type T = TFunction<'inventory'>

/** The protocol as text: head, one table and the sums. CSV and print sheet show the same content. */
export type InventoryProtocolDocument = {
  title: string
  head: [string, string][]
  columns: string[]
  rows: { id: string; cells: string[] }[]
  summary: [string, string][]
}

type ColumnKey =
  | 'location' | 'sku' | 'item' | 'unit' | 'expected' | 'counted' | 'difference' | 'unitValue'
  | 'stockValue' | 'differenceValue' | 'source' | 'countKind' | 'recount' | 'counter' | 'countedAt'
type HeadKey = 'number' | 'description' | 'company' | 'site' | 'scope' | 'effectiveDate' | 'status' | 'opened' | 'completed' | 'posted' | 'postingDate' | 'counters' | 'valuation'
type SummaryKey = 'stockValue' | 'surplus' | 'shortage' | 'balance' | 'unvalued' | 'uncounted' | 'assumedZero' | 'recountMissing' | 'notBooked'

type Column = {
  key: ColumnKey
  /** Value columns are left out for callers without the right to purchase prices. */
  isValue?: true
  cell: (line: InventoryCountProtocolLine, t: T) => string
}

/** Plain decimal comma without thousands separators, so Excel (de-AT) reads the cell as a number. */
function decimal(value: string | null | undefined, digits?: number): string {
  if (value == null || value === '') return ''
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) return ''
  return (digits == null ? String(Number(parsed.toFixed(3))) : parsed.toFixed(digits)).replace('.', ',')
}

/** Unit values are stored with four decimals; show them all so quantity × unit value adds up. */
function unitValue(value: string | null | undefined): string {
  if (value == null) return ''
  const fraction = String(Number(value)).split('.')[1]?.length ?? 0
  return decimal(value, Math.max(2, fraction))
}

const COLUMNS: readonly Column[] = [
  { key: 'location', cell: (line) => line.locationCode },
  { key: 'sku', cell: (line) => line.sku },
  { key: 'item', cell: (line) => line.itemName },
  { key: 'unit', cell: (line, t) => t(`unit.short.${line.unit}`, { defaultValue: line.unit }) },
  { key: 'expected', cell: (line) => decimal(line.expectedQty) },
  { key: 'counted', cell: (line) => decimal(line.countedQty) },
  { key: 'difference', cell: (line) => decimal(line.difference) },
  { key: 'unitValue', isValue: true, cell: (line) => unitValue(line.unitValue) },
  { key: 'stockValue', isValue: true, cell: (line) => decimal(line.stockValue, 2) },
  { key: 'differenceValue', isValue: true, cell: (line) => decimal(line.differenceValue, 2) },
  { key: 'source', isValue: true, cell: (line, t) => (line.valueSource ? t(`inventoryCounts.detail.valueSource.${line.valueSource}`) : '') },
  { key: 'countKind', cell: (line, t) => t(`inventoryCounts.export.countKind.${line.countKind}`) },
  { key: 'recount', cell: (line, t) => (line.recount === 'NONE' ? '' : t(`inventoryCounts.export.recount.${line.recount}`)) },
  { key: 'counter', cell: (line) => line.countedByName ?? '' },
  { key: 'countedAt', cell: (line) => (line.countedAt ? formatDateTime(line.countedAt) : '') },
]

function scopeText(protocol: InventoryCountProtocol, t: T): string {
  const scope = t(`inventoryCounts.scope.${protocol.scope}`)
  if (protocol.rootLocationCode) return `${scope} ${protocol.rootLocationCode}`
  return protocol.itemCount > 0 ? `${scope} (${protocol.itemCount})` : scope
}

function stepText(at: string | null | undefined, name: string | null | undefined): string {
  if (!at) return ''
  return [formatDateTime(at), name].filter(Boolean).join(' · ')
}

function headRows(protocol: InventoryCountProtocol, t: T): [string, string][] {
  const label = (key: HeadKey): string => t(`inventoryCounts.export.head.${key}`)
  return [
    [label('number'), protocol.countNumber],
    [label('description'), protocol.description ?? ''],
    [label('company'), protocol.companyName],
    [label('site'), protocol.siteName],
    [label('scope'), scopeText(protocol, t)],
    [label('effectiveDate'), formatIsoDateOnly(protocol.effectiveDate)],
    [label('status'), t(`inventoryCounts.export.status.${protocol.status === 'POSTED' ? 'POSTED' : 'COMPLETED'}`)],
    [label('opened'), stepText(protocol.openedAt, protocol.openedByName)],
    [label('completed'), stepText(protocol.completedAt, protocol.completedByName)],
    [label('posted'), stepText(protocol.postedAt, protocol.postedByName)],
    ...(protocol.postingDate ? [[label('postingDate'), formatIsoDateOnly(protocol.postingDate)] satisfies [string, string]] : []),
    [label('counters'), protocol.counterNames.join(', ')],
    [label('valuation'), protocol.valuesVisible ? t(`inventoryCounts.export.valuation.${protocol.valuation}`) : t('inventoryCounts.export.valuation.HIDDEN')],
  ]
}

function summaryRows(protocol: InventoryCountProtocol, t: T): [string, string][] {
  const label = (key: SummaryKey): string => t(`inventoryCounts.export.summary.${key}`)
  const { totals } = protocol
  const values: [string, string][] = totals
    ? [
        [label('stockValue'), decimal(totals.stockValue, 2)],
        [label('surplus'), decimal(totals.surplusValue, 2)],
        [label('shortage'), decimal(totals.shortageValue, 2)],
        [label('balance'), decimal(totals.balanceValue, 2)],
        [label('unvalued'), String(protocol.unvaluedCount)],
      ]
    : []
  return [
    ...values,
    [label('uncounted'), String(protocol.uncountedCount)],
    [label('assumedZero'), String(protocol.assumedZeroCount)],
    [label('recountMissing'), String(protocol.recountMissingCount)],
    [label('notBooked'), String(protocol.notBookedCount)],
  ]
}

export function buildInventoryProtocolDocument(protocol: InventoryCountProtocol, t: T): InventoryProtocolDocument {
  const columns = COLUMNS.filter((column) => protocol.valuesVisible || !column.isValue)
  return {
    title: t('inventoryCounts.export.title'),
    head: headRows(protocol, t),
    columns: columns.map((column) => t(`inventoryCounts.export.csv.${column.key}`)),
    rows: protocol.lines.map((line) => ({ id: line.lineId, cells: columns.map((column) => column.cell(line, t)) })),
    summary: summaryRows(protocol, t),
  }
}

export function inventoryProtocolCsvRows(document: InventoryProtocolDocument): string[][] {
  return [[document.title], ...document.head, [], document.columns, ...document.rows.map((row) => row.cells), [], ...document.summary]
}

export function inventoryProtocolFileName(protocol: Pick<InventoryCountProtocol, 'countNumber' | 'effectiveDate'>): string {
  return `inventur-${protocol.countNumber}-${protocol.effectiveDate.slice(0, 10)}.csv`
}

/** Downloads the protocol (head, all lines, sums; de-AT CSV) named after the count number and effective date. */
export function exportInventoryProtocol(protocol: InventoryCountProtocol, t: T): void {
  downloadCsv(serializeCsv(inventoryProtocolCsvRows(buildInventoryProtocolDocument(protocol, t))), inventoryProtocolFileName(protocol))
}
