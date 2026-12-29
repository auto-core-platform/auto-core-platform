import { useTranslation } from 'react-i18next'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import type { PickerlDue } from '@/features/vehicle-stock/pickerl-month'
import { intakePickerlMonth } from '@/features/workshop/pickerl-due-notice'

function DueLine({ month }: { month: string }) {
  const { t } = useTranslation('workshop')
  const available = selectEffectiveCapabilities(useAuthSession().data)?.pickerl57a === true
  if (!available) return null
  return (
    <div className="text-sm font-medium text-destructive" data-testid="intake-card-pickerl">
      {t('orderIntake.pickerlDue.due', { month })}
    </div>
  )
}

/** The hit card's §57a line, only while it is overdue or due soon. */
export function IntakePickerlLine({ due }: { due: PickerlDue | null | undefined }) {
  const month = intakePickerlMonth(due)
  return month ? <DueLine month={month} /> : null
}
