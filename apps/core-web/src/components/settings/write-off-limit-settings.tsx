import { useTranslation } from 'react-i18next'

import { useFinanceSettings } from '@/api/useFinance'
import { SettingsSectionHeading } from '@/components/settings/SettingsSectionHeading'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { formatCurrency, formatNumber } from '@/lib/format'
import { useSaveFinanceSetting } from './use-save-finance-setting'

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

const ADVANCE_DAYS = {
  field: 'customer_advance_due_days',
  labelKey: 'finance.customerAdvanceDays.label',
  choices: [14, 30, 60, 90],
  format: (value: number) => formatNumber(value),
} as const

function LimitSelect({ limit }: { limit: (typeof LIMITS)[number] | typeof ADVANCE_DAYS }) {
  const { t } = useTranslation('settings')
  const { data: settings } = useFinanceSettings()
  const { save, isPending } = useSaveFinanceSetting()
  const stored = settings?.[limit.field]
  const value = stored === undefined ? '' : String(Number(stored))
  const listed: readonly number[] = limit.choices
  // A value set through the API that is not listed stays selectable.
  const choices = value !== '' && !listed.includes(Number(value)) ? [...listed, Number(value)] : listed

  return (
    <div className="flex flex-wrap items-center gap-3">
      <Label htmlFor={limit.field}>{t(limit.labelKey)}</Label>
      <Select value={value} onValueChange={(next) => void save({ [limit.field]: Number(next) })} disabled={!settings || isPending}>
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

/** AUT-2925: after how many days credit without an invoice is shown as a task. */
export function CustomerAdvanceDaysSetting() {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-4 rounded-lg border bg-card p-6 shadow-sm" data-testid="customer-advance-days-setting">
      <div className="flex items-center gap-1">
        <SettingsSectionHeading title={t('finance.customerAdvanceDays.title')} />
        <InfoHint label={t('finance.customerAdvanceDays.title')}>{t('finance.customerAdvanceDays.info')}</InfoHint>
      </div>
      <LimitSelect limit={ADVANCE_DAYS} />
    </div>
  )
}
