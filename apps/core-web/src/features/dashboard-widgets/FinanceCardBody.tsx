import { useMemo, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useDunningDueSummary } from '@/api/dunning-due'
import { usePurchaseInvoiceSummary } from '@/api/purchase-invoice-summary'
import { useReceivableInvoices, useReceivablesSummary, type ReceivableRow, type ReceivablesSort } from '@/api/receivables'
import { NO_BANK_FILTERS, useBankTransactionSummary } from '@/api/useBankReconciliation'
import { DashboardCardError } from '@/components/dashboard/DashboardCardError'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency, formatDateShort } from '@/lib/format'
import type { ReceivablesFilter } from '@/lib/receivables-filter'
import { BILLS_DUE_HREF, BILLS_SKONTO_HREF, type FinanceCard, type FinanceCardKind } from '@/features/dashboard-widgets/finance-cards'

const ROW_LIMIT = 5
const OVERDUE_FILTER: ReceivablesFilter = { overdueOnly: true }
const EVERY_OPEN_ITEM: ReceivablesFilter = {}
const OLDEST_DUE_FIRST: ReceivablesSort = { field: 'dueDate', direction: 'asc' }

const LINK_CLASS = 'rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

type CardQuery<TData> = { data: TData | undefined; isError: boolean; refetch: () => unknown }

/** Loading and error state of one card: never a made-up zero. */
function CardData<TData>({ query, children }: { query: CardQuery<TData>; children: (data: TData) => ReactNode }) {
  const { t } = useTranslation('common')
  if (query.data !== undefined) return children(query.data)
  if (query.isError) {
    return <DashboardCardError showPlaceholder={false} message={t('dashboard.loadWidgetFailed')} onRetry={() => void query.refetch()} />
  }
  return <p className="text-sm text-muted-foreground">{t('dashboard.loadingWidget')}</p>
}

/** Count and sum of everything the linked, filtered list holds. */
function Figure({ href, count, amount, note }: { href: string; count: number; amount: string; note?: string }) {
  return (
    <Link to={href} className={`${LINK_CLASS} block border border-transparent py-4 text-center transition hover:border-border`}>
      <span className="block text-4xl font-bold tracking-tight">{count}</span>
      <span className="mt-1 block text-xl font-semibold tabular-nums">{formatCurrency(amount)}</span>
      {note ? <span className="mt-1 block text-xs text-muted-foreground">{note}</span> : null}
    </Link>
  )
}

function OverdueInvoicesBody({ href }: { href: string }) {
  const { t } = useTranslation('common')
  const query = useReceivablesSummary(OVERDUE_FILTER, true)
  return (
    <CardData query={query}>
      {(summary) => (
        <Figure
          href={href}
          count={summary.invoiceCount}
          amount={summary.totalOverdue}
          note={summary.nonEurInvoiceCount > 0 ? t('dashboard.finance.nonEur', { count: summary.nonEurInvoiceCount }) : undefined}
        />
      )}
    </CardData>
  )
}

function OpenInvoiceRow({ row }: { row: ReceivableRow }) {
  const { t } = useTranslation('common')
  return (
    <li className="border-b text-sm last:border-b-0">
      <Link to={`${APP_ROUTE_PATHS.salesInvoices}/${encodeURIComponent(row.id)}`} className={`${LINK_CLASS} flex min-h-11 flex-col justify-center py-2 hover:underline`}>
        <span className="break-words">{[row.invoiceNumber, row.customerName].filter(Boolean).join(' · ')}</span>
        <span className="text-muted-foreground tabular-nums">
          {formatCurrency(row.outstanding, row.currency ?? undefined)}
          {row.dueDate ? ` · ${t('dashboard.finance.dueOn', { date: formatDateShort(row.dueDate) })}` : null}
        </span>
      </Link>
    </li>
  )
}

function OpenInvoicesBody({ href }: { href: string }) {
  const { t } = useTranslation('common')
  const { query, rows } = useReceivableInvoices(EVERY_OPEN_ITEM, OLDEST_DUE_FIRST)
  const data = useMemo(() => (query.data ? rows.slice(0, ROW_LIMIT) : undefined), [query.data, rows])
  return (
    <CardData query={{ data, isError: query.isError, refetch: query.refetch }}>
      {(shown) =>
        shown.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('dashboard.noWidgetData')}</p>
        ) : (
          <>
            <ul>
              {shown.map((row) => (
                <OpenInvoiceRow key={row.id} row={row} />
              ))}
            </ul>
            <Link to={href} className={`${LINK_CLASS} flex min-h-11 items-center text-sm font-medium text-primary hover:underline`} data-testid="widget-list-open-all">
              {t('dashboard.openFullList')}
            </Link>
          </>
        )
      }
    </CardData>
  )
}

function BillsDueBody() {
  const { t } = useTranslation('common')
  const query = usePurchaseInvoiceSummary({})
  return (
    <CardData query={query}>
      {({ pay_week, skonto }) => (
        <>
          <Figure href={BILLS_DUE_HREF} count={pay_week.count} amount={pay_week.amount} />
          <Link to={BILLS_SKONTO_HREF} className={`${LINK_CLASS} flex min-h-11 items-center justify-center text-sm text-primary hover:underline`}>
            {t('dashboard.finance.skonto', { count: skonto.count, amount: formatCurrency(skonto.amount) })}
          </Link>
        </>
      )}
    </CardData>
  )
}

function BankLinesBody({ href }: { href: string }) {
  const query = useBankTransactionSummary(NO_BANK_FILTERS)
  return (
    <CardData query={query}>
      {(summary) => <Figure href={href} count={summary.unmatchedCount} amount={summary.unmatchedOpenAmount} />}
    </CardData>
  )
}

function DunningDueBody({ href }: { href: string }) {
  const { t } = useTranslation('common')
  const query = useDunningDueSummary()
  return (
    <CardData query={query}>
      {(summary) => (
        <Figure
          href={href}
          count={summary.noticeCount}
          amount={summary.outstandingTotal}
          note={t('dashboard.finance.dunningInvoices', { count: summary.invoiceCount })}
        />
      )}
    </CardData>
  )
}

const BODIES: Record<FinanceCardKind, (props: { href: string }) => ReactNode> = {
  overdueInvoices: OverdueInvoicesBody,
  openInvoices: OpenInvoicesBody,
  billsDue: BillsDueBody,
  bankLines: BankLinesBody,
  dunningDue: DunningDueBody,
}

export function FinanceCardBody({ card }: { card: FinanceCard }) {
  const Body = BODIES[card.kind]
  return <Body href={card.href} />
}
