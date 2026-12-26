import type { TFunction } from 'i18next'
import type { NotExportedControlSum, NotExportedItem, NotExportedKind } from '@/api/useAccountingExportNotExported'
import { csvDecimal, serializeCsv } from '@/lib/csv'
import { formatIsoDateOnly } from '@/lib/format/display'

const ITEM_COLUMNS = ['date', 'reference', 'party', 'quantity', 'amount', 'discount', 'reason'] as const

function itemCells(item: NotExportedItem, t: TFunction<'finance'>) {
  return [
    formatIsoDateOnly(item.date),
    item.reference,
    item.party,
    csvDecimal(item.quantity),
    item.amount === null ? t('accountingExportReadiness.notExported.noCost') : csvDecimal(item.amount),
    csvDecimal(item.discount),
    item.reason ?? null,
  ]
}

const header = (columns: readonly (typeof ITEM_COLUMNS)[number][], t: TFunction<'finance'>) =>
  columns.map((column) => t(`accountingExportReadiness.notExported.columns.${column}`))

/** The single items as the office enters them: German numbers, one line per item. */
export function notExportedCsv(items: readonly NotExportedItem[], t: TFunction<'finance'>): string {
  return serializeCsv([header(ITEM_COLUMNS, t), ...items.map((item) => itemCells(item, t))])
}

export type NotExportedCsvGroup = { kind: NotExportedKind; month: string; items: readonly NotExportedItem[] }

const SUM_COLUMNS = ['received', 'exported', 'notExported', 'difference'] as const

/** The whole list of the period for the tax adviser, followed by the control total per bank account. */
export function notExportedListCsv(
  groups: readonly NotExportedCsvGroup[],
  sums: readonly NotExportedControlSum[],
  t: TFunction<'finance'>,
): string {
  const rows: (string | null)[][] = [
    [
      t('accountingExportReadiness.notExported.columns.kind'),
      t('accountingExportReadiness.notExported.columns.month'),
      ...header(ITEM_COLUMNS, t),
    ],
    ...groups.flatMap(({ kind, month, items }) =>
      items.map((item) => [t(`accountingExportReadiness.notExported.kinds.${kind}`), month, ...itemCells(item, t)]),
    ),
  ]
  if (sums.length > 0) {
    rows.push(
      [],
      [t('accountingExportReadiness.notExported.controlSum.title')],
      [
        t('accountingExportReadiness.notExported.columns.month'),
        t('accountingExportReadiness.notExported.controlSum.iban'),
        ...SUM_COLUMNS.map((column) => t(`accountingExportReadiness.notExported.controlSum.${column}`)),
      ],
      ...sums.map((sum) => [sum.month, sum.iban, ...SUM_COLUMNS.map((column) => csvDecimal(sum[column]))]),
    )
  }
  return serializeCsv(rows)
}
