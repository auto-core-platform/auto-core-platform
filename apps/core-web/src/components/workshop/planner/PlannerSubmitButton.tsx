import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import type { PlannerSubmitReason } from '@/features/workshop/planner/usePlannerSlotChecks'

/** The sheet's primary action with its visible reason line directly underneath while it is blocked. */
export function PlannerSubmitButton({ id, label, reason, pending, className, wrapperClassName, onClick }: {
  id: string
  label: string
  reason: PlannerSubmitReason | null
  pending: boolean
  className?: string
  wrapperClassName?: string
  onClick: () => void
}) {
  const { t } = useTranslation('workshop')
  const text = reason ? t(`planner.createSheet.reason.${reason}`) : null
  return (
    <div className={wrapperClassName}>
      <Button className={className} onClick={onClick} disabled={Boolean(reason) || pending} aria-describedby={disabledReasonDescribedBy(id, text)}>
        {label}
      </Button>
      <DisabledReason id={id} reason={text} className="mt-1" />
    </div>
  )
}
