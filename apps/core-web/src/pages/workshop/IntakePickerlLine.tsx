import { useTranslation } from 'react-i18next'
import { isHuAuDue } from '@/lib/i18n/inspection-wording'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import type { PickerlDue } from '@/features/vehicle-stock/pickerl-month'
import { intakePickerlMonth } from '@/features/workshop/pickerl-due-notice'

function DueLine({ month, huAu }: { month: string; huAu: boolean }) {
  const { t } = useTranslation('workshop')
  const pickerl57a = selectEffectiveCapabilities(useAuthSession().data)?.pickerl57a === true
  // A HU/AU hit is named for every viewer (AUT-4309).
  if (!huAu && !pickerl57a) return null
  return (
    <div className="text-sm font-medium text-destructive" data-testid="intake-card-pickerl">
      {t('orderIntake.pickerlDue.due', { month, context: huAu ? 'huAu' : undefined })}
    </div>
  )
}

/** The hit card's §57a or HU/AU line, only while it is overdue or due soon. */
export function IntakePickerlLine({ due }: { due: PickerlDue | null | undefined }) {
  const month = intakePickerlMonth(due)
  return month ? <DueLine month={month} huAu={isHuAuDue(due)} /> : null
}
