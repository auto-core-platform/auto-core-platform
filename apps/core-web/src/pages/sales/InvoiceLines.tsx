import { useTranslation } from 'react-i18next'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { RecordTable, type RecordColumn, type RecordGroup } from '@/components/page/RecordTable'
import { EmptyValue } from '@/components/ui/empty-value'
import { InfoHint } from '@/components/ui/info-hint'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCurrency, formatPercent, formatQuantity } from '@/lib/format'
import { roundMoney } from '@/lib/money'
import { formatLineDiscount, toNumber, type InvoiceLineSummary } from './invoice-detail-lines'
import type { InvoiceLinesState } from './use-invoice-lines'

type RemainingLine = InvoiceCreditContextResponseDto['remainingLines'][number]
type Column = RecordColumn<InvoiceLineSummary>

const sumOf = (lines: readonly InvoiceLineSummary[]) => formatCurrency(roundMoney(lines.reduce((sum, line) => sum + line.netAfterDiscount, 0)))

/** What can still be credited per line; none while nothing was credited, because then it only repeats the quantity. */
function useRemainingColumn(lines: readonly InvoiceLineSummary[], remainingLines: readonly RemainingLine[] = []): Column[] {
  const { t } = useTranslation('sales')
  const byItem = new Map(remainingLines.map((line) => [line.originalItemId, toNumber(line.remainingQuantity)]))
  const isCredited = ({ item }: InvoiceLineSummary) => byItem.has(item.id) && byItem.get(item.id) !== toNumber(item.quantity)
  const first = lines.find(isCredited)
  if (!first) return []
  const label = t('invoices.detail.columns.remaining')
  const hint = <InfoHint label={t('invoices.detail.columns.remainingHintLabel')}>{t('invoices.detail.columns.remainingHint')}</InfoHint>
  return [
    {
      id: 'remaining',
      header: <span className="inline-flex items-center gap-1">{label}{hint}</span>,
      label,
      kind: 'number',
      onPhone: isCredited,
      cell: (line) => {
        const rest = byItem.get(line.item.id)
        if (rest === undefined) return <EmptyValue />
        // A phone card has no column title to explain it, so the first line does.
        return line === first ? <>{formatQuantity(rest)} <span className="@min-[40rem]/table:hidden">{hint}</span></> : formatQuantity(rest)
      },
    },
  ]
}

function useLineColumns(invoice: Invoice, lines: readonly InvoiceLineSummary[], remainingLines?: readonly RemainingLine[]): Column[] {
  const { t } = useTranslation('sales')
  const remaining = useRemainingColumn(lines, remainingLines)
  const header = (key: 'description' | 'qty' | 'unitPrice' | 'discount' | 'tax' | 'total') => t(`invoices.detail.columns.${key}`)
  const discount: Column = {
    id: 'discount', header: header('discount'), kind: 'number',
    cell: (line) => (line.discountAmount > 0 ? formatLineDiscount(line) : <EmptyValue />),
  }
  const tax: Column = {
    id: 'tax', header: header('tax'), kind: 'number',
    // A phone card names only a rate that differs from the usual one.
    onPhone: ({ item }) => toNumber(item.tax_rate) !== invoice.allowed_tax_rates?.[0],
    cell: ({ item }) => formatPercent(toNumber(item.tax_rate), { maximumFractionDigits: 2 }),
  }
  return [
    { id: 'description', header: header('description'), phone: 'title', cell: ({ item }) => item.description },
    { id: 'qty', header: header('qty'), kind: 'number', cell: ({ item }) => formatQuantity(toNumber(item.quantity)) },
    ...remaining,
    { id: 'price', header: header('unitPrice'), kind: 'number', cell: ({ item }) => formatCurrency(toNumber(item.unit_price)) },
    ...(lines.some((line) => line.discountAmount > 0) ? [discount] : []),
    // Margin-scheme (§ 24 UStG) invoices show no VAT rate on lines.
    ...(invoice.tax_mode === 'MARGIN_SCHEME' ? [] : [tax]),
    { id: 'total', header: header('total'), kind: 'number', phone: 'amount', cell: (line) => formatCurrency(line.netAfterDiscount) },
  ]
}

/** The billed lines, for a workshop invoice under the tasks of its order. */
export function InvoiceLines({ invoice, state, remainingLines }: { invoice: Invoice; state: InvoiceLinesState; remainingLines?: readonly RemainingLine[] }) {
  const { t } = useTranslation('sales')
  const { lines, groups } = state
  const columns = useLineColumns(invoice, lines, remainingLines)
  if (state.isLoading) return <Skeleton className="h-40 w-full rounded-xl" />
  // One group needs no sum: it would only repeat the total. The name of its task still says what was done.
  const shown: RecordGroup<InvoiceLineSummary>[] =
    groups.length > 1
      ? groups.map(({ key, title, lines: rows }) => ({
          id: key,
          title,
          rows,
          total: { label: t('invoices.detail.taskSubtotal'), value: sumOf(rows) },
        }))
      : [{ id: 'all', title: groups[0]?.isTask ? groups[0].title : undefined, rows: lines }]
  return <RecordTable label={t('invoices.detail.lineItems')} columns={columns} groups={shown} rowId={({ item }) => item.id} empty={t('invoices.detail.noLineItems')} />
}
