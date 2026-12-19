import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Empty, EmptyDescription } from '@/components/ui/empty'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { formatKpiPeriod, money, number } from './workshop-kpi-format'
import { LaborPerformanceCard, type KpiGroupBy } from './workshop-kpi-report-cards'
import { ClockedRatioValue } from './workshop-kpi-thin-value'
import {
  buildKpiMatrix,
  matrixMetricSuffix,
  matrixMetricValue,
  matrixRowSums,
  type KpiMatrix,
  type KpiMatrixMetric,
  type KpiMatrixRow,
  type KpiPeriodMode,
  type KpiMatrixSums,
} from './workshop-kpi-matrix'

const METRICS: KpiMatrixMetric[] = ['utilisation', 'productivity', 'sold']

type Selected = { name: string; row: KpiMatrixRow }

function CellDetails({ selected, missing, onClose }: { selected: Selected | null; missing: string; onClose: () => void }) {
  const { t } = useTranslation('reports')
  const row = selected?.row
  const entries: Array<[string, ReactNode]> = row
    ? [
        [t('workshopKpi.laborPerformance.columns.utilisation'), number(row.utilisation_percent, ' %', missing)],
        [t('workshopKpi.laborPerformance.columns.productivity'), <ClockedRatioValue key="p" value={row.productivity_percent} formatted={number(row.productivity_percent, ' %', missing)} missing={missing} />],
        [t('workshopKpi.laborPerformance.columns.sold'), number(row.sold_hours, '', missing)],
        [t('workshopKpi.laborPerformance.columns.available'), number(row.available_hours, '', missing)],
        [t('workshopKpi.laborPerformance.columns.clocked'), number(row.clocked_hours, '', missing)],
        [t('workshopKpi.laborPerformance.columns.laborNet'), money(row.labor_net_revenue, missing)],
        [t('workshopKpi.laborPerformance.columns.partsNet'), money(row.parts_net_revenue, missing)],
        [t('workshopKpi.laborPerformance.columns.feesNet'), money(row.fees_net_revenue, missing)],
        [t('workshopKpi.laborPerformance.columns.orders'), String(row.closed_orders)],
      ]
    : []

  return (
    <Dialog open={Boolean(selected)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="kpi-matrix-details">
        <DialogHeader>
          <DialogTitle>{selected ? `${selected.name} · ${formatKpiPeriod(selected.row.period, selected.row)}` : ''}</DialogTitle>
          <DialogDescription className="sr-only">{t('workshopKpi.matrix.detailsTitle')}</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          {entries.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  )
}

function sumText(sums: KpiMatrixSums, metric: KpiMatrixMetric, missing: string, withHint = false): ReactNode {
  const value = matrixMetricValue(sums, metric)
  const text = number(value, matrixMetricSuffix(metric), missing)
  return withHint && metric === 'productivity' ? <ClockedRatioValue value={value} formatted={text} missing={missing} /> : text
}

function MatrixTable({ matrix, metric, missing, unassignedLabel, onSelect }: { matrix: KpiMatrix; metric: KpiMatrixMetric; missing: string; unassignedLabel: string; onSelect: (selected: Selected) => void }) {
  const { t } = useTranslation('reports')
  return (
    <Table className="max-sm:min-w-max" data-testid="kpi-matrix">
      <TableHeader>
        <TableRow>
          <TableHead>{t('workshopKpi.laborPerformance.columns.mechanic')}</TableHead>
          {matrix.periods.map((period) => (
            <TableHead key={period} className="whitespace-nowrap">{formatKpiPeriod(period, matrix.periodDays.get(period))}</TableHead>
          ))}
          <TableHead>{t('workshopKpi.matrix.total')}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {matrix.lines.map((line) => {
          const name = line.unassigned ? unassignedLabel : (line.name ?? '')
          return (
            <TableRow key={line.key}>
              <TableCell className="whitespace-nowrap">
                {name}
                {line.inactive && <Badge variant="secondary" className="ml-2">{t('workshopKpi.inactive')}</Badge>}
              </TableCell>
              {matrix.periods.map((period) => {
                const cell = line.cells.get(period)
                return (
                  <TableCell key={period} className="p-0 tabular-nums">
                    {cell ? (
                      <button
                        type="button"
                        className="min-h-11 w-full min-w-16 px-3 text-right hover:bg-muted"
                        aria-label={t('workshopKpi.matrix.openCell', { mechanic: name, period: formatKpiPeriod(period, matrix.periodDays.get(period)) })}
                        onClick={() => onSelect({ name, row: cell })}
                      >
                        {sumText(matrixRowSums(cell), metric, missing)}
                      </button>
                    ) : (
                      <span className="block px-3 text-right text-muted-foreground">{missing}</span>
                    )}
                  </TableCell>
                )
              })}
              <TableCell className="text-right font-semibold tabular-nums" data-testid="kpi-matrix-row-sum">{sumText(line.sums, metric, missing, true)}</TableCell>
            </TableRow>
          )
        })}
      </TableBody>
      <TableFooter className="border-t-2 border-border font-semibold">
        <TableRow>
          <TableHead scope="row" className="h-auto text-foreground">{t('workshopKpi.matrix.total')}</TableHead>
          {matrix.periods.map((period) => (
            <TableCell key={period} className="text-right tabular-nums" data-testid="kpi-matrix-column-sum">
              {sumText(matrix.columnSums.get(period) as KpiMatrixSums, metric, missing, true)}
            </TableCell>
          ))}
          <TableCell className="text-right tabular-nums" data-testid="kpi-matrix-grand-sum">{sumText(matrix.grand, metric, missing, true)}</TableCell>
        </TableRow>
      </TableFooter>
    </Table>
  )
}

export function KpiMatrixCard({
  report,
  isLoading,
  missing,
  metric,
  onMetricChange,
}: {
  report: WorkshopKpiReport | undefined
  isLoading: boolean
  missing: string
  metric: KpiMatrixMetric
  onMetricChange: (metric: KpiMatrixMetric) => void
}) {
  const { t } = useTranslation('reports')
  const [selected, setSelected] = useState<Selected | null>(null)
  const matrix = report && report.data.length > 0 ? buildKpiMatrix(report) : null

  return (
    <Card data-testid="kpi-matrix-card">
      <CardHeader>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <CardTitle>{t('workshopKpi.matrix.title')}</CardTitle>
          <div className="grid gap-1 text-sm">
            <label htmlFor="workshop-report-metric">{t('workshopKpi.matrix.metric')}</label>
            <Select value={metric} onValueChange={(value) => onMetricChange(value as KpiMatrixMetric)}>
              <SelectTrigger id="workshop-report-metric" className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {METRICS.map((option) => (
                  <SelectItem key={option} value={option}>{t(`workshopKpi.matrix.metrics.${option}`)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardHeader>
      <CardContent className="[contain:inline-size]">
        {isLoading ? (
          <Skeleton className="h-40 w-full" />
        ) : matrix ? (
          <div className="overflow-x-auto">
            <MatrixTable matrix={matrix} metric={metric} missing={missing} unassignedLabel={t('workshopKpi.unassignedRow.label')} onSelect={setSelected} />
          </div>
        ) : (
          <Empty className="p-4 md:p-4">
            <EmptyDescription>{t('workshopKpi.laborPerformance.empty')}</EmptyDescription>
          </Empty>
        )}
      </CardContent>
      <CellDetails selected={selected} missing={missing} onClose={() => setSelected(null)} />
    </Card>
  )
}

/** The matrix (mechanic rows split per period) or the classic performance table. */
export function KpiLaborSection({
  groupBy,
  period,
  report,
  previousReport,
  isLoading,
  missing,
  metric,
  onMetricChange,
}: {
  groupBy: KpiGroupBy
  period: KpiPeriodMode
  report: WorkshopKpiReport | undefined
  previousReport: WorkshopKpiReport | undefined
  isLoading: boolean
  missing: string
  metric: KpiMatrixMetric
  onMetricChange: (metric: KpiMatrixMetric) => void
}) {
  return groupBy === 'mechanic' && period !== 'range' ? (
    <KpiMatrixCard report={report} isLoading={isLoading} missing={missing} metric={metric} onMetricChange={onMetricChange} />
  ) : (
    <LaborPerformanceCard report={report} previousReport={previousReport} isLoading={isLoading} missing={missing} />
  )
}
