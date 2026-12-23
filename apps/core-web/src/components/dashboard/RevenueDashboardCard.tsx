import { useTranslation } from 'react-i18next'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useDashboardRevenue, type DashboardRevenue } from '@/api/dashboard-revenue'
import { ManagementCard } from '@/components/dashboard/management-card-parts'
import { InfoHint } from '@/components/ui/info-hint'
import { formatCurrency, formatDate } from '@/lib/format'

const KINDS = ['labor', 'parts', 'vehicles', 'other'] as const

const money = (value: string) => formatCurrency(Number(value))

function RevenueFigures({ current, previous }: Pick<DashboardRevenue, 'current' | 'previous'>) {
  const { t } = useTranslation('common')
  if (Number(current.total) === 0 && Number(previous.total) === 0) {
    return <p className="text-sm text-muted-foreground">{t('dashboard.revenue.empty')}</p>
  }
  return (
    <>
      <p className="text-2xl font-bold" data-testid="revenue-total">
        {money(current.total)}
      </p>
      <p className="text-sm text-muted-foreground">{t('dashboard.revenue.previous', { value: money(previous.total) })}</p>
      <dl className="mt-3 space-y-1 text-sm">
        {KINDS.map((kind) => (
          <div key={kind} className="flex flex-wrap items-baseline justify-between gap-x-2" data-testid={`revenue-${kind}`}>
            <dt className="text-muted-foreground">{t(`dashboard.revenue.${kind}`)}</dt>
            <dd className="text-right">
              <span className="font-semibold">{money(current[kind])}</span>{' '}
              <span className="text-xs text-muted-foreground">{t('dashboard.revenue.previous', { value: money(previous[kind]) })}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">
        {t('dashboard.revenue.period', {
          from: formatDate(current.from),
          to: formatDate(current.to),
          previousFrom: formatDate(previous.from),
          previousTo: formatDate(previous.to),
        })}
      </p>
    </>
  )
}

/** Month-to-date net revenue against the same period of the previous month (AUT-2862). */
export function RevenueDashboardCard() {
  const { t } = useTranslation('common')
  const allowed = can(useAccess(), 'report.revenue.read')
  const revenue = useDashboardRevenue(allowed)
  if (!allowed) return null
  return (
    <ManagementCard
      testId="dashboard-revenue"
      title={t('dashboard.revenue.title')}
      hint={<InfoHint label={t('dashboard.revenue.hintLabel')}>{t('dashboard.revenue.hint')}</InfoHint>}
      isError={revenue.isError}
      onRetry={() => void revenue.refetch()}
    >
      {revenue.data && <RevenueFigures current={revenue.data.current} previous={revenue.data.previous} />}
    </ManagementCard>
  )
}
