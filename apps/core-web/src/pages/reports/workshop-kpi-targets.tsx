import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useWorkshopKpiTargets, type WorkshopKpiTargets } from '@/api/workshop-kpi-targets'
import { formatNumber } from '@/lib/format'
import { cn } from '@/lib/utils'
import { kpiTargetStatus, type KpiTargetMetric, type KpiTargetState } from './workshop-kpi-target-status'

/** Where the targets are maintained (settings tab "Arbeit"). */
const KPI_TARGET_SETTINGS_PATH = '/settings/labor'

/** Settings link that opens the targets of the given site (the report's site may differ from the active one). */
export function kpiTargetSettingsPath(siteId: string): string {
  const query = siteId ? `?${new URLSearchParams({ siteId })}` : ''
  return `${KPI_TARGET_SETTINGS_PATH}${query}#kpi-targets`
}

/** `loaded` is false until the targets arrived (or failed to load): no hint and no traffic light then. */
export type KpiTargetValues = Record<KpiTargetMetric, string | null> & { loaded: boolean }

const NO_TARGETS: KpiTargetValues = { utilisation: null, productivity: null, loaded: false }

export function targetValues(targets: WorkshopKpiTargets | undefined): KpiTargetValues {
  return targets
    ? { utilisation: targets.utilisationTargetPercent, productivity: targets.productivityTargetPercent, loaded: true }
    : NO_TARGETS
}

const KpiTargetsContext = createContext<KpiTargetValues>(NO_TARGETS)

/** Gives the report's tiles, table and cards the targets of the selected site; without a provider nothing is marked. */
export function KpiTargetsProvider({ siteId, enabled = true, children }: { siteId: string; enabled?: boolean; children: ReactNode }) {
  const query = useWorkshopKpiTargets(siteId, enabled)
  const values = useMemo(() => targetValues(query.data), [query.data])
  return <KpiTargetsContext.Provider value={values}>{children}</KpiTargetsContext.Provider>
}

export function useKpiTargets(): KpiTargetValues {
  return useContext(KpiTargetsContext)
}

const STATE_STYLE: Record<KpiTargetState, { className: string; Icon: typeof CheckCircle2 }> = {
  met: { className: 'text-success', Icon: CheckCircle2 },
  near: { className: 'text-warning', Icon: AlertTriangle },
  below: { className: 'text-destructive', Icon: XCircle },
}

/** Traffic light as text plus icon (never colour alone): state, deviation in percentage points and the target for assistive tech. */
export function KpiTargetBadge({ metric, value, target }: { metric: KpiTargetMetric; value: string | number | null | undefined; target: string | null }) {
  const { t } = useTranslation('reports')
  const status = kpiTargetStatus(value, target)
  if (!status) return null
  const { className, Icon } = STATE_STYLE[status.state]
  const labels: Record<KpiTargetState, string> = {
    met: t('workshopKpi.target.met'),
    near: t('workshopKpi.target.near'),
    below: t('workshopKpi.target.below'),
  }
  const sign = status.diff > 0 ? '+' : status.diff < 0 ? '−' : ''
  const diff = formatNumber(Math.abs(status.diff), { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  return (
    <span
      data-testid={`kpi-target-${metric}`}
      data-state={status.state}
      className={cn('flex items-center gap-1 text-xs font-medium', className)}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{labels[status.state]} · {sign}{diff} {t('workshopKpi.compare.ppUnit')}</span>
      <span className="sr-only">{t('workshopKpi.target.goal', { target: formatNumber(Number(target), { maximumFractionDigits: 2 }) })}</span>
    </span>
  )
}

/** Badge of one report row value, using the targets of the surrounding provider. */
export function KpiRowTargetBadge({ metric, value }: { metric: KpiTargetMetric; value: string | null | undefined }) {
  const targets = useKpiTargets()
  return <KpiTargetBadge metric={metric} value={value} target={targets[metric]} />
}

/** "No target yet" note with the link to the setting (plain text for members who cannot change targets). */
export function KpiTargetMissingHint({ targets, siteId, className }: { targets: KpiTargetValues | undefined; siteId: string; className?: string }) {
  const { t } = useTranslation('reports')
  const canManage = can(useAccess(), 'workshop.kpi_target.manage')
  if (!targets?.loaded || (targets.utilisation != null && targets.productivity != null)) return null
  return (
    <p role="status" className={cn('flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground', className)} data-testid="kpi-target-missing">
      <span>{t('workshopKpi.target.missing')}</span>
      {canManage && (
        <Link to={kpiTargetSettingsPath(siteId)} className="inline-flex min-h-11 items-center font-medium text-primary underline">
          {t('workshopKpi.target.set')}
        </Link>
      )}
    </p>
  )
}

/** Report-page variant: reads the targets from the provider. */
export function ReportTargetMissingHint({ siteId }: { siteId: string }) {
  return <KpiTargetMissingHint targets={useKpiTargets()} siteId={siteId} />
}
