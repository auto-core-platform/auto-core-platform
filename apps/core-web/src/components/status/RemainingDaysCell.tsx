import { useTranslation } from 'react-i18next'
import { daysUntil, remainingDaysTone, viennaToday, type RemainingDaysTone } from '@/lib/remaining-days'
import { StatusBadge } from './StatusBadge'

const TONE_STATUS: Record<RemainingDaysTone, string> = {
  expired: 'GEWAEHRLEISTUNG_EXPIRED',
  urgent: 'GEWAEHRLEISTUNG_EXPIRED',
  soon: 'GEWAEHRLEISTUNG_EXPIRING_SOON',
  ok: 'GEWAEHRLEISTUNG_ACTIVE',
}

/** Time left until an end day (`YYYY-MM-DD`): "heute", "morgen", "in 10 Tagen"; red up to 7 days, yellow up to 30. */
export function RemainingDaysCell({ endsOn, today = viennaToday() }: { endsOn: string; today?: string }) {
  const { t } = useTranslation('common')
  const days = daysUntil(endsOn, today)
  const label =
    days === 0
      ? t('remainingDays.today')
      : days === 1
        ? t('remainingDays.tomorrow')
        : days > 1
          ? t('remainingDays.inDays', { count: days })
          : days === -1
            ? t('remainingDays.overdueOne')
            : t('remainingDays.overdue', { count: -days })
  return <StatusBadge status={TONE_STATUS[remainingDaysTone(days)]} label={label} />
}

/** A formatted end day; grey with "abgelaufen" once the day is before today. */
export function ExpiredAwareDate({ endsOn, label, today = viennaToday() }: { endsOn: string; label: string; today?: string }) {
  const { t } = useTranslation('common')
  if (daysUntil(endsOn, today) >= 0) return <>{label}</>
  return (
    <span className="text-muted-foreground">
      {label}
      <span className="ml-2 text-xs">{t('remainingDays.expired')}</span>
    </span>
  )
}
