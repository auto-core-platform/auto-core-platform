import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useFinanceSettings, useUpdateFinanceSettings } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatNumber } from '@/lib/format'

const LIMITS = [
  {
    field: 'write_off_small_amount_limit',
    labelKey: 'finance.writeOffLimits.smallAmount',
    choices: [0, 1, 2, 5, 10, 20],
    format: (value: number) => formatCurrency(value),
  },
  {
    field: 'write_off_skonto_percent_limit',
    labelKey: 'finance.writeOffLimits.skontoPercent',
    choices: [0, 1, 2, 3, 4, 5],
    format: (value: number) => `${formatNumber(value)} %`,
  },
] as const

function LimitSelect({ limit }: { limit: (typeof LIMITS)[number] }) {
  const { t } = useTranslation(['settings', 'common'])
  const { data: settings } = useFinanceSettings()
  const update = useUpdateFinanceSettings()
  const stored = settings?.[limit.field]
  const value = stored === undefined ? '' : String(Number(stored))
  const listed: readonly number[] = limit.choices
  // A value set through the API that is not listed stays selectable.
  const choices = value !== '' && !listed.includes(Number(value)) ? [...listed, Number(value)] : listed

  const save = async (next: string) => {
    try {
      await update.mutateAsync({ [limit.field]: Number(next) })
      toast.success(t('finance.toast.updated'))
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('finance.toast.updateFailed')))
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Label htmlFor={limit.field}>{t(limit.labelKey)}</Label>
      <Select value={value} onValueChange={(next) => void save(next)} disabled={!settings || update.isPending}>
        <SelectTrigger id={limit.field} className="min-h-11 w-32">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {choices.map((choice) => (
            <SelectItem key={choice} value={String(choice)} className="min-h-11">
              {limit.format(choice)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

/** AUT-2915: up to which rest a bank allocation may write off a Skonto or a small amount. */
export function WriteOffLimitSettings() {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm" data-testid="write-off-limit-settings">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.writeOffLimits.title')} />
        <InfoHint label={t('finance.writeOffLimits.title')}>{t('finance.writeOffLimits.info')}</InfoHint>
      </div>
      {LIMITS.map((limit) => (
        <LimitSelect key={limit.field} limit={limit} />
      ))}
    </div>
  )
}
