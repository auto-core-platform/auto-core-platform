import type { TFunction } from 'i18next'
import type { RevenueStatement } from '@/api/revenue-statement'
import { csvDecimal, serializeCsv } from '@/lib/csv'

/**
 * One line per document, without a sum line, so a spreadsheet can add the columns up. Dates stay
 * ISO (read as dates by any locale), amounts use the decimal comma, credit notes are negative.
 */
export function serializeRevenueCsv(statement: RevenueStatement, t: TFunction<'finance'>): string {
  const header = (['date', 'kind', 'number', 'customer', 'source', 'net', 'vat', 'gross'] as const).map((key) =>
    t(`revenue.columns.${key}`),
  )
  const sources = new Map(statement.by_source.map((row) => [row.source, t(`revenue.source.${row.source}`)]))
  return serializeCsv([
    header,
    ...statement.documents.map((row) => [
      row.date,
      t(`revenue.kind.${row.kind}`),
      row.number,
      row.customer_name,
      sources.get(row.source),
      csvDecimal(row.net),
      csvDecimal(row.vat),
      csvDecimal(row.gross),
    ]),
  ])
}
