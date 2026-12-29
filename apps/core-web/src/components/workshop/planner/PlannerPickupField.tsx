import { useTranslation } from 'react-i18next'
import { PickupDateTimeField } from '@/components/workshop/PickupDateTimeField'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import type { PlannerPickup } from '@/features/workshop/planner/usePlannerPickup'

/** "Abholung zugesagt" with the end of the appointment as one-tap suggestion; an earlier pickup only gets a hint. */
export function PlannerPickupField({ pickup, endAt }: { pickup: PlannerPickup; endAt: string }) {
  const { t } = useTranslation('workshop')
  if (!pickup.visible) return null
  const suggestion = pickup.suggestionFor(endAt)
  const beforeEnd = Boolean(pickup.iso && endAt) && Date.parse(pickup.iso) < Date.parse(endAt)
  return (
    <div className="space-y-2" data-testid="planner-pickup">
      <Label htmlFor="planner-pickup">{t('planner.createSheet.pickup.label')}</Label>
      <PickupDateTimeField
        id="planner-pickup"
        value={pickup.value}
        onChange={pickup.setValue}
        describedBy={beforeEnd ? 'planner-pickup-hint' : undefined}
        onTextInvalidChange={pickup.setTextInvalid}
        onPendingTimeChange={pickup.setTimePending}
      />
      {suggestion && suggestion !== pickup.value && (
        <Button type="button" variant="outline" size="sm" className="min-h-11 sm:min-h-9" data-action-exempt="ui-state" onClick={() => pickup.setValue(suggestion)}>
          {t('planner.createSheet.pickup.useEnd')}
        </Button>
      )}
      {beforeEnd && (
        <p id="planner-pickup-hint" role="status" className="text-xs font-medium text-warning">
          {t('planner.createSheet.pickup.beforeEnd')}
        </p>
      )}
    </div>
  )
}
