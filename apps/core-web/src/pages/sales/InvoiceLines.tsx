import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { Invoice } from '@/api/types'
import type { InvoiceCreditContextResponseDto } from '@/api/useCreditNotes'
import { RecordTable, type RecordColumn, type RecordGroup } from '@/components/page/RecordTable'
import { EmptyValue } from '@/components/ui/empty-value'
import { InfoHint } from '@/components/ui/info-hint'
import { Skeleton } from '@/components/ui/skeleton'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency, formatPercent, formatQuantity } from '@/lib/format'
import { formatIsoDateOnlyLocalized } from '@/lib/format/display'
import { formatCustomerName } from '@/lib/format-customer-name'
import { roundMoney } from '@/lib/money'
import { formatLineDiscount, toNumber, type InvoiceDelivery, type InvoiceLineSummary } from './invoice-detail-lines'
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

/** "LS-2026-000001 · 03.12.2026 · SO-2026-1001 · Bestellt von …"; the order is a link for who may read it. */
function DeliveryTitle({ delivery }: { delivery: InvoiceDelivery }) {
  const { t, i18n } = useTranslation('sales')
  const canReadOrder = can(useAccess(), 'sales.order.read')
  const orderedBy = formatCustomerName(delivery.ordering_customer)
  return (
    <>
      {delivery.number} · {formatIsoDateOnlyLocalized(delivery.date, i18n.language)} ·{' '}
      {canReadOrder ? (
        <Link to={APP_ROUTE_PATHS.salesOrderDetail.replace(':id', delivery.sales_order_id)} className="text-primary hover:underline max-sm:inline-flex max-sm:min-h-11 max-sm:items-center">
          {delivery.order_number}
        </Link>
      ) : delivery.order_number}
      {delivery.customer_order_number ? <span className="break-all font-normal"> · {t('orders.customerNumber.short', { number: delivery.customer_order_number })}</span> : null}
      {orderedBy ? <span className="font-normal"> · {t('invoices.collective.orderedBy', { name: orderedBy })}</span> : null}
    </>
  )
}

/** The billed lines: under the tasks of a workshop order, or under the deliveries of a collective invoice. */
export function InvoiceLines({ invoice, state, remainingLines }: { invoice: Invoice; state: InvoiceLinesState; remainingLines?: readonly RemainingLine[] }) {
  const { t } = useTranslation('sales')
  const { lines, groups } = state
  const columns = useLineColumns(invoice, lines, remainingLines)
  if (state.isLoading) return <Skeleton className="h-40 w-full rounded-xl" />
  const [first] = groups
  // One group needs no sum: it would only repeat the total. The name of its task still says what was done.
  const shown: RecordGroup<InvoiceLineSummary>[] =
    groups.length > 1 || first?.delivery
      ? groups.map(({ key, title, delivery, lines: rows }) => ({
          id: key,
          title: delivery ? <DeliveryTitle delivery={delivery} /> : title,
          rows,
          total: { label: delivery ? t('invoices.collective.deliverySubtotal') : t('invoices.detail.taskSubtotal'), value: sumOf(rows) },
        }))
      : [{ id: 'all', title: first?.isTask ? first.title : undefined, rows: lines }]
  return <RecordTable label={t('invoices.detail.lineItems')} columns={columns} groups={shown} rowId={({ item }) => item.id} empty={t('invoices.detail.noLineItems')} />
}
