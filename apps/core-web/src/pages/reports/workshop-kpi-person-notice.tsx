import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { WorkshopKpiReport } from '@/api/workshop-kpi-reports'
import { InfoHint } from '@/components/ui/info-hint'
import { PERSON_REPORT_SETTINGS_PATH } from './workshop-kpi-person-figures'

/** Says why performance fields are empty (AUT-3975), and where the management can turn the evaluation on. */
export function KpiPersonNotice({ report, disabled }: { report: WorkshopKpiReport | undefined; disabled: boolean }) {
  const { t } = useTranslation('reports')
  const canManage = can(useAccess(), 'workshop.kpi_person_report.manage')
  const hidden = Boolean(report && [report.totals, ...report.data].some((row) => row.figures_hidden))
  if (!hidden && !disabled) return null
  return (
    <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground" data-testid="kpi-person-notice">
      {disabled && <span role="status">{t('workshopKpi.personFigures.off')}</span>}
      {hidden && <span role="status">{t('workshopKpi.personFigures.hidden')}</span>}
      <InfoHint label={t('workshopKpi.personFigures.hintLabel')}>{t('workshopKpi.personFigures.info')}</InfoHint>
      {disabled && canManage && (
        <Link to={PERSON_REPORT_SETTINGS_PATH} className="inline-flex min-h-11 items-center text-primary underline">
          {t('workshopKpi.personFigures.settings')}
        </Link>
      )}
    </div>
  )
}
