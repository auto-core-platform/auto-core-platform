import type { TFunction } from 'i18next'
import type { NotExportedControlSum, NotExportedItem, NotExportedListItem } from '@/api/useAccountingExportNotExported'
import { csvDecimal, serializeCsv } from '@/lib/csv'
import { formatIsoDateOnly } from '@/lib/format/display'

/** The typed reason, or the name of the one ACP set itself. */
export function itemReason(item: NotExportedItem, t: TFunction<'finance'>): string | null {
  return item.reasonCode ? t(`accountingExportReadiness.notExported.reasons.${item.reasonCode}`) : (item.reason ?? null)
}

const ITEM_COLUMNS = ['date', 'reference', 'party', 'quantity', 'amount', 'discount', 'reason'] as const

function itemCells(item: NotExportedItem, t: TFunction<'finance'>) {
  return [
    formatIsoDateOnly(item.date),
    item.reference,
    item.party,
    csvDecimal(item.quantity),
    item.amount === null ? t('accountingExportReadiness.notExported.noCost') : csvDecimal(item.amount),
    csvDecimal(item.discount),
    itemReason(item, t),
  ]
}

const header = (columns: readonly (typeof ITEM_COLUMNS)[number][], t: TFunction<'finance'>) =>
  columns.map((column) => t(`accountingExportReadiness.notExported.columns.${column}`))

/** The single items as the office enters them: German numbers, one line per item. */
export function notExportedCsv(items: readonly NotExportedItem[], t: TFunction<'finance'>): string {
  return serializeCsv([header(ITEM_COLUMNS, t), ...items.map((item) => itemCells(item, t))])
}

const SUM_COLUMNS = ['received', 'exported', 'notExported', 'difference'] as const

/** The whole list of the period for the tax adviser, followed by the control total per bank account. */
export function notExportedListCsv(
  items: readonly NotExportedListItem[],
  sums: readonly NotExportedControlSum[],
  t: TFunction<'finance'>,
): string {
  const rows: (string | null)[][] = [
    [
      t('accountingExportReadiness.notExported.columns.kind'),
      t('accountingExportReadiness.notExported.columns.month'),
      ...header(ITEM_COLUMNS, t),
    ],
    ...items.map((item) => [
      t(`accountingExportReadiness.notExported.kinds.${item.kind}`),
      item.date.slice(0, 7),
      ...itemCells(item, t),
    ]),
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
