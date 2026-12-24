import { useTranslation } from 'react-i18next'

/** The fixed appointment type of a §57a booking: the order gets the inspection task, so there is nothing to pick. */
export function PlannerPickerlType({ visible }: { visible: boolean }) {
  const { t } = useTranslation('workshop')
  if (!visible) return null
  return (
    <div className="space-y-1" data-testid="planner-pickerl-type">
      <p className="text-sm font-medium">{t('planner.createSheet.appointmentType')}</p>
      <p className="text-sm text-muted-foreground">{t('planner.createSheet.pickerlType')}</p>
    </div>
  )
}
