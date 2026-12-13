import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { buttonVariants } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { displayIsoDate, effectiveDateBounds, latestYearEnd, isEffectiveDateOutOfRange, type EffectiveDateBounds } from './inventory-count-effective-date'

/** Allowed Stichtag range: the client's own until the API names its range in a rejection. */
export function useEffectiveDateRange(value: string) {
  const today = formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)
  const clientBounds = useMemo(() => effectiveDateBounds(today), [today])
  const [serverBounds, setServerBounds] = useState<EffectiveDateBounds | null>(null)
  const bounds = serverBounds ?? clientBounds
  return { today, bounds, outOfRange: isEffectiveDateOutOfRange(value, bounds), setServerBounds }
}

const QUICK_PICK_CLASS = cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'min-h-11')

type FieldProps = {
  value: string
  onChange: (iso: string) => void
  today: string
  bounds: EffectiveDateBounds
  outOfRange: boolean
}

/** Stichtag input with quick picks and the range error at the field. */
export function InventoryCountEffectiveDateField({ value, onChange, today, bounds, outOfRange }: FieldProps) {
  const { t } = useTranslation('inventory')
  const yearEnd = latestYearEnd(today, bounds)
  return (
    <div className="space-y-2">
      <Label htmlFor="inventory-count-date">{t('inventoryCounts.create.effectiveDate')}</Label>
      <DateField
        id="inventory-count-date"
        value={value}
        minDate={bounds.min}
        maxDate={bounds.max}
        aria-invalid={outOfRange}
        aria-describedby={outOfRange ? 'inventory-count-date-error' : undefined}
        onChange={onChange}
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" className={QUICK_PICK_CLASS} onClick={() => onChange(today)}>
          {t('inventoryCounts.create.dateToday')}
        </button>
        <button type="button" className={QUICK_PICK_CLASS} disabled={yearEnd === null} onClick={() => yearEnd && onChange(yearEnd)}>
          {t('inventoryCounts.create.dateEndOfYear')}
        </button>
      </div>
      {outOfRange ? (
        <p id="inventory-count-date-error" role="alert" data-testid="inventory-count-date-error" className="text-sm text-destructive">
          {t('inventoryCounts.create.dateOutOfRange', { min: displayIsoDate(bounds.min), max: displayIsoDate(bounds.max) })}
        </p>
      ) : null}
    </div>
  )
}
