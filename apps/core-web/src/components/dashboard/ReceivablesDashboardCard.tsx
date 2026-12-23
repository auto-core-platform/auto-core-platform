import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { useReceivablesSummary, type ReceivablesSummary } from '@/api/receivables'
import { MANAGEMENT_LINK, ManagementCard } from '@/components/dashboard/management-card-parts'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency } from '@/lib/format'
import { canReadReceivables } from '@/lib/receivables-access'

function ReceivablesFigures({ summary }: { summary: ReceivablesSummary }) {
  const { t } = useTranslation('common')
  if (summary.invoiceCount === 0 && summary.nonEurInvoiceCount === 0) {
    return <p className="text-sm text-muted-foreground">{t('dashboard.receivables.empty')}</p>
  }
  const figures = [
    { id: 'open', value: summary.totalOutstanding, to: APP_ROUTE_PATHS.receivables, tone: '' },
    { id: 'overdue', value: summary.totalOverdue, to: `${APP_ROUTE_PATHS.receivables}?overdueOnly=true`, tone: 'text-destructive' },
  ] as const
  return (
    <>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {figures.map((figure) => (
          <Link key={figure.id} to={figure.to} className={`${MANAGEMENT_LINK} flex-col !items-start`} data-testid={`receivables-${figure.id}`}>
            <span className="text-sm text-muted-foreground">{t(`dashboard.receivables.${figure.id}`)}</span>
            <span className={`text-2xl font-bold ${figure.tone}`}>{formatCurrency(Number(figure.value))}</span>
          </Link>
        ))}
      </div>
      {summary.nonEurInvoiceCount > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">{t('dashboard.receivables.nonEur', { count: summary.nonEurInvoiceCount })}</p>
      ) : null}
    </>
  )
}

/** Open and overdue receivables as amounts, each linking to the open items behind it (AUT-2862). */
export function ReceivablesDashboardCard() {
  const { t } = useTranslation('common')
  const allowed = canReadReceivables(useAccess())
  const summary = useReceivablesSummary({}, allowed)
  if (!allowed) return null
  return (
    <ManagementCard
      testId="dashboard-receivables"
      title={t('dashboard.receivables.title')}
      isError={summary.isError}
      onRetry={() => void summary.refetch()}
    >
      {summary.data && <ReceivablesFigures summary={summary.data} />}
    </ManagementCard>
  )
}
