import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useFinanceSettings, useUpdateFinanceSettings } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatNumber } from '@/lib/format'

const CHOICES = Array.from({ length: 11 }, (_, index) => index)

/** AUT-3871: from which gross surplus over the approved estimate the customer has to agree (0 to 10 %). */
export function EstimateOverrunSettings() {
  const { t } = useTranslation(['settings', 'common'])
  const { data: settings } = useFinanceSettings()
  const update = useUpdateFinanceSettings()
  const stored = settings?.estimate_overrun_threshold_pct
  const value = stored === undefined ? '' : String(Number(stored))
  // A higher value set earlier stays until somebody changes it.
  const choices = value !== '' && !CHOICES.includes(Number(value)) ? [...CHOICES, Number(value)] : CHOICES

  const save = async (next: string) => {
    try {
      await update.mutateAsync({ estimate_overrun_threshold_pct: Number(next) })
      toast.success(t('finance.toast.updated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.toast.updateFailed')))
    }
  }

  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm" data-testid="estimate-overrun-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.estimateOverrun.title')} />
        <InfoHint label={t('finance.estimateOverrun.title')}>{t('finance.estimateOverrun.info')}</InfoHint>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Label htmlFor="estimate-overrun-threshold">{t('finance.estimateOverrun.label')}</Label>
        <Select value={value} onValueChange={(next) => void save(next)} disabled={!settings || update.isPending}>
          <SelectTrigger id="estimate-overrun-threshold" className="min-h-11 w-28">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {choices.map((choice) => (
              <SelectItem key={choice} value={String(choice)} className="min-h-11">
                {`${formatNumber(choice)} %`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
