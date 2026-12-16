import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { useUpdateWorkshopKpiTargets, useWorkshopKpiTargets } from '@/api/workshop-kpi-targets'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { SettingsSubsectionHeading } from './SettingsSectionHeading'
import { formatTargetInput, parseTargetInput } from './workshop-kpi-targets-model'

type Field = 'utilisation' | 'productivity'

/** Target values of the active site for the workshop KPI report and dashboard card (owners and admins only). */
function TargetsForm({ siteId }: { siteId: string }) {
  const { t } = useTranslation('settings')
  const query = useWorkshopKpiTargets(siteId)
  const mutation = useUpdateWorkshopKpiTargets(siteId)
  const [values, setValues] = useState<Record<Field, string>>({ utilisation: '', productivity: '' })
  const [touched, setTouched] = useState(false)

  useEffect(() => {
    if (!query.data) return
    setValues({
      utilisation: formatTargetInput(query.data.utilisationTargetPercent),
      productivity: formatTargetInput(query.data.productivityTargetPercent),
    })
    setTouched(false)
  }, [query.data])

  const parsed = { utilisation: parseTargetInput(values.utilisation), productivity: parseTargetInput(values.productivity) }
  const invalid = (field: Field) => touched && parsed[field] === 'invalid'
  const hasErrors = parsed.utilisation === 'invalid' || parsed.productivity === 'invalid'

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setTouched(true)
    if (parsed.utilisation === 'invalid' || parsed.productivity === 'invalid') return
    try {
      await mutation.mutateAsync({ utilisationTargetPercent: parsed.utilisation, productivityTargetPercent: parsed.productivity })
      toast.success(t('kpiTargets.saved'))
    } catch (error) {
      toast.error(getErrorMessage(error, t('kpiTargets.saveFailed')))
    }
  }

  if (query.isError) {
    return (
      <p role="alert" className="text-sm text-destructive" data-testid="kpi-targets-load-failed">
        {getErrorMessage(query.error, t('kpiTargets.loadFailed'))}
      </p>
    )
  }

  const fields: Array<[Field, string]> = [
    ['utilisation', t('kpiTargets.utilisation')],
    ['productivity', t('kpiTargets.productivity')],
  ]
  return (
    <form onSubmit={(event) => void save(event)} className="space-y-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map(([field, label]) => (
          <div key={field} className="space-y-1">
            <Label htmlFor={`kpi-target-${field}`}>{label}</Label>
            <Input
              id={`kpi-target-${field}`}
              inputMode="decimal"
              className="min-h-11"
              value={values[field]}
              disabled={query.isLoading}
              placeholder={t('kpiTargets.placeholder')}
              aria-invalid={invalid(field)}
              aria-describedby={invalid(field) ? `kpi-target-${field}-error` : undefined}
              onChange={(event) => {
                setTouched(true)
                setValues((current) => ({ ...current, [field]: event.target.value }))
              }}
            />
            {invalid(field) && (
              <p id={`kpi-target-${field}-error`} role="alert" className="text-sm text-destructive">
                {t('kpiTargets.invalid')}
              </p>
            )}
          </div>
        ))}
      </div>
      <Button type="submit" className="min-h-11" disabled={mutation.isPending || query.isLoading || hasErrors}>
        {t('kpiTargets.save')}
      </Button>
    </form>
  )
}

const KPI_TARGETS_SECTION_ID = 'kpi-targets'

export function WorkshopKpiTargetsCard() {
  const { t } = useTranslation('settings')
  const canManage = can(useAccess(), 'workshop.kpi_target.manage')
  const session = useAuthSession()
  const sites = useMySites()
  const [searchParams] = useSearchParams()
  const [chosen, setChosen] = useState<string | null>(null)
  const list = sites.data ?? []
  const requested = searchParams.get('siteId')
  const fallback = session.data?.activeSiteId ?? list[0]?.id ?? ''
  const siteId = [chosen, requested, fallback].find((id) => id && list.some((site) => site.id === id)) ?? ''
  const site = list.find((entry) => entry.id === siteId)
  const sectionRef = useRef<HTMLElement>(null)
  const visible = canManage && Boolean(site)
  // The card only renders once the sites are loaded, so scroll when it appears (no focus change).
  useEffect(() => {
    if (visible && window.location.hash === `#${KPI_TARGETS_SECTION_ID}`) sectionRef.current?.scrollIntoView?.({ block: 'start' })
  }, [visible])
  if (!canManage || !site) return null
  return (
    <section id={KPI_TARGETS_SECTION_ID} ref={sectionRef} className="space-y-4 rounded-lg border bg-card p-4 shadow-sm sm:p-6" aria-labelledby="kpi-targets-heading" data-testid="kpi-targets-card">
      <div className="flex items-center gap-2">
        <SettingsSubsectionHeading id="kpi-targets-heading" title={t('kpiTargets.title')} />
        <InfoHint label={t('kpiTargets.infoLabel')}>{t('kpiTargets.info')}</InfoHint>
      </div>
      <p className="text-sm text-muted-foreground" data-testid="kpi-targets-site">{t('kpiTargets.site', { site: site.name })}</p>
      {list.length > 1 && (
        <div className="max-w-xs space-y-1">
          <Label htmlFor="kpi-target-site">{t('kpiTargets.siteSwitch')}</Label>
          <Select value={siteId} onValueChange={setChosen}>
            <SelectTrigger id="kpi-target-site" className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {list.map((entry) => (
                <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      <TargetsForm key={siteId} siteId={siteId} />
    </section>
  )
}
