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
  const rows = [
    { id: 'total', tone: 'text-base font-bold' },
    ...KINDS.map((id) => ({ id, tone: 'font-semibold' })),
  ] as const
  return (
    <>
      <table className="w-full text-sm">
        <caption className="sr-only">{t('dashboard.revenue.title')}</caption>
        <thead>
          <tr className="text-xs text-muted-foreground">
            <th scope="col">
              <span className="sr-only">{t('dashboard.revenue.kind')}</span>
            </th>
            <th scope="col" className="pb-1 pl-2 text-right font-normal">
              {t('dashboard.revenue.thisMonth')}
            </th>
            <th scope="col" className="pb-1 pl-2 text-right font-normal">
              {t('dashboard.revenue.lastMonth')}
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((row) => (
            <tr key={row.id} data-testid={`revenue-${row.id}`} className="align-baseline">
              <th scope="row" className="py-0.5 text-left font-normal text-muted-foreground">
                {t(`dashboard.revenue.${row.id}`)}
              </th>
              <td className={`whitespace-nowrap py-0.5 pl-2 text-right ${row.tone}`}>{money(current[row.id])}</td>
              <td className="whitespace-nowrap py-0.5 pl-2 text-right text-xs text-muted-foreground">{money(previous[row.id])}</td>
            </tr>
          ))}
        </tbody>
      </table>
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
      hint={<InfoHint label={t('dashboard.revenue.infoLabel')}>{t('dashboard.revenue.info')}</InfoHint>}
      isError={revenue.isError}
      onRetry={() => void revenue.refetch()}
    >
      {revenue.data && <RevenueFigures current={revenue.data.current} previous={revenue.data.previous} />}
    </ManagementCard>
  )
}
