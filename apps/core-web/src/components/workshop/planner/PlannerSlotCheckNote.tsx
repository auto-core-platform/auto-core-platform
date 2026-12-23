import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import type { PlannerSlotCheckStatus } from '@/features/workshop/planner/usePlannerSlotDayData'

/** Says that absence and occupancy of the chosen dates are not checked (yet), so silence never reads as "free". */
export function PlannerSlotCheckNote({ status, onRetry }: { status: PlannerSlotCheckStatus; onRetry: () => void }) {
  const { t } = useTranslation('workshop')
  if (status === 'ready') return null
  if (status === 'loading') {
    return (
      <p role="status" data-testid="planner-slot-checking" className="text-sm text-muted-foreground">
        {t('planner.createSheet.slotCheck.loading')}
      </p>
    )
  }
  return (
    <Alert data-testid="planner-slot-unchecked" className="border-warning/30 bg-warning/10 text-warning">
      <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
        {t(`planner.createSheet.slotCheck.${status}`)}
        {status === 'error' && (
          <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onRetry}>
            {t('planner.createSheet.slotCheck.retry')}
          </Button>
        )}
      </AlertDescription>
    </Alert>
  )
}
