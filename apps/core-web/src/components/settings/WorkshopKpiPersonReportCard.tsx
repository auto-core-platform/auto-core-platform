import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useUpdateWorkshopKpiPersonReport, useWorkshopKpiPersonReport, type WorkshopKpiPersonReport, type WorkshopKpiPersonReportInput } from '@/api/workshop-kpi-person-report'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { PERSON_REPORT_SECTION_ID } from '@/pages/reports/workshop-kpi-person-figures'
import { SettingsSubsectionHeading } from './SettingsSectionHeading'

type Basis = NonNullable<WorkshopKpiPersonReportInput['basis']>
const BASES: Basis[] = ['WORKS_AGREEMENT', 'NO_WORKS_COUNCIL_CONSENT']
const REASON_ID = 'kpi-person-report-reason'

/** Country-specific works-council hint; a tenant with both countries reads both. */
function LegalHint({ countries }: { countries: WorkshopKpiPersonReport['countries'] }) {
  const { t } = useTranslation('settings')
  const shown = countries.length ? countries : (['AT', 'DE'] as const)
  return (
    <div className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm" data-testid="kpi-person-report-hint">
      {shown.map((country) => (
        <p key={country}>{country === 'DE' ? t('kpiPersonReport.hintDe') : t('kpiPersonReport.hintAt')}</p>
      ))}
    </div>
  )
}

function useSave() {
  const { t } = useTranslation('settings')
  const mutation = useUpdateWorkshopKpiPersonReport()
  const save = async (body: WorkshopKpiPersonReportInput) => {
    try {
      await mutation.mutateAsync(body)
      toast.success(body.enabled ? t('kpiPersonReport.enabledToast') : t('kpiPersonReport.disabledToast'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('kpiPersonReport.saveFailed')))
    }
  }
  return { save, pending: mutation.isPending }
}

function EnableForm({ setting }: { setting: WorkshopKpiPersonReport }) {
  const { t } = useTranslation('settings')
  const [basis, setBasis] = useState<Basis | ''>('')
  const { save, pending } = useSave()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (basis) void save({ enabled: true, basis })
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm font-medium" data-testid="kpi-person-report-state">{t('kpiPersonReport.off')}</p>
      <LegalHint countries={setting.countries} />
      <fieldset aria-required="true">
        <legend className="text-sm font-medium">{t('kpiPersonReport.basisLabel')}</legend>
        {BASES.map((value) => (
          <label key={value} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="radio" name="kpi-person-basis" className="size-4 shrink-0" checked={basis === value} onChange={() => setBasis(value)} />
            {t(`kpiPersonReport.basis.${value}`)}
          </label>
        ))}
      </fieldset>
      <Button type="submit" className="min-h-11" disabled={!basis || pending} aria-describedby={basis ? undefined : REASON_ID}>
        {t('kpiPersonReport.enable')}
      </Button>
      <DisabledReason id={REASON_ID} reason={basis ? null : t('kpiPersonReport.chooseBasis')} />
    </form>
  )
}

function DisableForm({ setting }: { setting: WorkshopKpiPersonReport }) {
  const { t } = useTranslation('settings')
  const { save, pending } = useSave()
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void save({ enabled: false })
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="text-sm" data-testid="kpi-person-report-state">
        <p className="font-medium">{t('kpiPersonReport.on')}</p>
        <p className="text-muted-foreground">
          {t('kpiPersonReport.confirmed', { name: setting.enabled_by_name ?? '—', date: setting.enabled_at ? formatDate(setting.enabled_at) : '—' })}
        </p>
        {setting.basis && <p className="text-muted-foreground">{t(`kpiPersonReport.basis.${setting.basis}`)}</p>}
      </div>
      <Button type="submit" variant="outline" className="min-h-11" disabled={pending}>
        {t('kpiPersonReport.disable')}
      </Button>
    </form>
  )
}

/** AUT-3975: the management turns the per-person KPI evaluation on after confirming the works-council hint. */
export function WorkshopKpiPersonReportCard() {
  const { t } = useTranslation('settings')
  const canManage = can(useAccess(), 'workshop.kpi_person_report.manage')
  const query = useWorkshopKpiPersonReport(canManage)
  const sectionRef = useRef<HTMLElement>(null)
  const loaded = canManage && !query.isPending
  useEffect(() => {
    if (loaded && window.location.hash === `#${PERSON_REPORT_SECTION_ID}`) sectionRef.current?.scrollIntoView?.({ block: 'start' })
  }, [loaded])
  if (!loaded) return null
  return (
    <section id={PERSON_REPORT_SECTION_ID} ref={sectionRef} className="space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-6" aria-labelledby="kpi-person-report-heading" data-testid="kpi-person-report-card">
      <SettingsSubsectionHeading id="kpi-person-report-heading" title={t('kpiPersonReport.title')} />
      {query.isError ? (
        <p role="alert" className="text-sm text-destructive">{getErrorMessage(query.error, t('kpiPersonReport.loadFailed'))}</p>
      ) : query.data.enabled ? (
        <DisableForm setting={query.data} />
      ) : (
        <EnableForm setting={query.data} />
      )}
    </section>
  )
}
