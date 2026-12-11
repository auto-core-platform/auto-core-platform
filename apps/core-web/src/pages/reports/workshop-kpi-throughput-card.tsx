import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { InfoHint } from '@/components/ui/info-hint'
import { TableSkeleton } from '@/components/ui/skeleton-presets'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { formatDateTime } from '@/lib/format'
import { formatKpiPeriod, number } from './workshop-kpi-format'

type Throughput = WorkshopKpiReport['throughput']

function PeriodRows({ throughput, missing }: { throughput: Throughput; missing: string }) {
  const { t } = useTranslation('reports')
  const rows = [...throughput.periods, { ...throughput.totals, period: t('workshopKpi.totalPeriod') }]

  return rows.map((row, index) => (
    <TableRow key={`${row.period}-${index}`}>
      <TableCell>{index < throughput.periods.length ? formatKpiPeriod(row.period) : row.period}</TableCell>
      <TableCell>{row.completed_orders}</TableCell>
      <TableCell>{number(row.avg_lead_time_hours, ' h', missing)}</TableCell>
      <TableCell>{number(row.avg_ready_to_invoice_hours, ' h', missing)}</TableCell>
    </TableRow>
  ))
}

function LongestOrderRows({ throughput }: { throughput: Throughput }) {
  const { t } = useTranslation('reports')

  if (throughput.longest_orders.length === 0) {
    return (
      <TableRow>
        <TableCell colSpan={5}>
          <Empty className="p-4 md:p-4">
            <EmptyDescription>{t('workshopKpi.throughput.empty')}</EmptyDescription>
          </Empty>
        </TableCell>
      </TableRow>
    )
  }

  return throughput.longest_orders.map((order) => (
    <TableRow key={order.workshop_order_id}>
      <TableCell>
        <Link
          to={`/workshop/orders/${order.workshop_order_id}`}
          className="inline-flex min-h-11 items-center font-medium text-primary underline-offset-4 hover:underline"
        >
          {order.order_number}
        </Link>
      </TableCell>
      <TableCell>{order.vehicle_label}</TableCell>
      <TableCell>{formatDateTime(order.intake_at)}</TableCell>
      <TableCell>{formatDateTime(order.completed_at)}</TableCell>
      <TableCell>{number(order.lead_time_hours, ' h')}</TableCell>
    </TableRow>
  ))
}

export function ThroughputCard({
  report,
  isLoading,
  missing,
}: {
  report: WorkshopKpiReport | undefined
  isLoading: boolean
  missing: string
}) {
  const { t } = useTranslation('reports')
  const throughput = report?.throughput

  return (
    <Card data-testid="kpi-throughput-card">
      <CardHeader>
        <div className="flex items-center gap-1">
          <CardTitle>{t('workshopKpi.throughput.title')}</CardTitle>
          <InfoHint label={t('workshopKpi.throughput.title')}>{t('workshopKpi.throughput.info')}</InfoHint>
        </div>
      </CardHeader>
      <CardContent className="[contain:inline-size]">
        <Table className="max-sm:min-w-max max-sm:whitespace-nowrap">
          <TableHeader>
            <TableRow>
              <TableHead>{t('workshopKpi.throughput.columns.period')}</TableHead>
              <TableHead>{t('workshopKpi.throughput.columns.completed')}</TableHead>
              <TableHead>{t('workshopKpi.throughput.columns.leadTime')}</TableHead>
              <TableHead>{t('workshopKpi.throughput.columns.readyToInvoice')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {isLoading || !throughput ? (
              <TableSkeleton cols={4} />
            ) : (
              <PeriodRows throughput={throughput} missing={missing} />
            )}
          </TableBody>
        </Table>
        <h3 className="mb-2 mt-5 text-sm font-semibold">{t('workshopKpi.throughput.longestTitle')}</h3>
        <Table className="max-sm:min-w-max max-sm:whitespace-nowrap">
          <TableHeader>
            <TableRow>
              <TableHead>{t('workshopKpi.throughput.columns.order')}</TableHead>
              <TableHead>{t('workshopKpi.throughput.columns.vehicle')}</TableHead>
              <TableHead>{t('workshopKpi.throughput.columns.intake')}</TableHead>
              <TableHead>{t('workshopKpi.throughput.columns.ready')}</TableHead>
              <TableHead>{t('workshopKpi.throughput.columns.duration')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {throughput ? <LongestOrderRows throughput={throughput} /> : <TableSkeleton cols={5} />}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  )
}
