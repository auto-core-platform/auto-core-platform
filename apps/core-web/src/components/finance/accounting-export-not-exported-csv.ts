import type { TFunction } from 'i18next'
import type { NotExportedItem } from '@/api/useAccountingExportNotExported'
import { csvDecimal, serializeCsv } from '@/lib/csv'
import { formatIsoDateOnly } from '@/lib/format/display'

/** The single items as the office enters them: German numbers, one line per item. */
export function notExportedCsv(items: readonly NotExportedItem[], t: TFunction<'finance'>): string {
  const columns = ['date', 'reference', 'party', 'quantity', 'amount', 'discount'] as const
  return serializeCsv([
    columns.map((column) => t(`accountingExportReadiness.notExported.columns.${column}`)),
    ...items.map((item) => [
      formatIsoDateOnly(item.date),
      item.reference,
      item.party,
      csvDecimal(item.quantity),
      item.amount === null ? t('accountingExportReadiness.notExported.noCost') : csvDecimal(item.amount),
      csvDecimal(item.discount),
    ]),
  ])
}
