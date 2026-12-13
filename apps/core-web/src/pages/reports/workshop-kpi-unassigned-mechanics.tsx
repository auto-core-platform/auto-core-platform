import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Active mechanics without a site in their work schedule are missing from "Available"; shown only when there are some. */
const MAX_NAMES = 3

export function UnassignedMechanicsNotice({ report }: { report: WorkshopKpiReport }) {
  const { t } = useTranslation('reports')
  const mechanics = report.meta.unassigned_mechanics ?? []
  if (mechanics.length === 0) return null
  const shown = mechanics.slice(0, MAX_NAMES).map((mechanic) => mechanic.name).join(', ')
  const names = mechanics.length > MAX_NAMES
    ? t('workshopKpi.laborPerformance.unassignedMechanicsMore', { names: shown, count: mechanics.length - MAX_NAMES })
    : shown

  return (
    <p role="status" className="mt-3 text-sm" data-testid="kpi-unassigned-mechanics">
      {t('workshopKpi.laborPerformance.unassignedMechanics', {
        count: mechanics.length,
        names,
      })}{' '}
      <Link to={APP_ROUTE_PATHS.hrEmployees} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2">
        {t('workshopKpi.laborPerformance.unassignedMechanicsLink')} →
      </Link>
    </p>
  )
}
