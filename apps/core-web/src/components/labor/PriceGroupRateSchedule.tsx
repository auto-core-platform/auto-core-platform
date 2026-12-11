import { useTranslation } from 'react-i18next'

import { useLaborPriceGroupRateImpact, type LaborPriceGroup } from '@/api/labor'
import { DateField } from '@/components/ui/date-field'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/format'
import { changedRate, todayIso, type PriceGroupFormState } from './price-group-form'

const isoToDisplay = (iso: string) => iso.split('-').reverse().join('.')

/** Rate changes of a group, newest first: planned ones are marked, the one valid today too. */
export function PriceGroupRateHistory({ group }: { group: LaborPriceGroup }) {
  const { t } = useTranslation('settings')
  if (group.rates.length === 0) return null
  const today = todayIso()
  const currentFrom = group.rates.find((rate) => rate.valid_from <= today)?.valid_from
  return (
    <div className="space-y-1" data-testid="price-group-rate-history">
      <div className="text-sm font-medium">{t('labor.priceGroups.rateChange.history')}</div>
      <ul className="space-y-0.5 text-sm text-muted-foreground">
        {group.rates.map((rate) => (
          <li key={rate.id} data-testid="price-group-rate-history-row">
            {t('labor.priceGroups.rateChange.from', {
              date: isoToDisplay(rate.valid_from),
            })}
            : {formatCurrency(rate.hourly_rate)}
            {rate.valid_from > today ? ` · ${t('labor.priceGroups.rateChange.planned')}` : ''}
            {rate.valid_from === currentFrom ? ` · ${t('labor.priceGroups.rateChange.current')}` : ''}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** "Gültig ab" for an edited rate plus the open lines that still carry another rate. */
export function PriceGroupRateChange({
  group,
  form,
  onValidFrom,
}: {
  group: LaborPriceGroup
  form: PriceGroupFormState
  onValidFrom: (iso: string) => void
}) {
  const { t } = useTranslation('settings')
  const rate = changedRate(form, group)
  const impact = useLaborPriceGroupRateImpact(group.id, rate, form.validFrom, rate !== null && form.validFrom !== '')
  if (rate === null) return null
  return (
    <div className="space-y-2" data-testid="price-group-rate-change">
      <div className="space-y-1">
        <div className="flex items-center gap-1">
          <Label htmlFor="price-group-valid-from">{t('labor.priceGroups.rateChange.validFrom')}</Label>
          <InfoHint label={t('labor.priceGroups.rateChange.hintLabel')}>{t('labor.priceGroups.rateChange.startNote')}</InfoHint>
        </div>
        <DateField id="price-group-valid-from" value={form.validFrom} minDate={todayIso()} onChange={onValidFrom} />
      </div>
      {impact.data ? (
        <p role="status" className="text-sm text-muted-foreground" data-testid="price-group-rate-impact">
          {t('labor.priceGroups.rateChange.impact', {
            count: impact.data.open_positions,
          })}
        </p>
      ) : null}
    </div>
  )
}
