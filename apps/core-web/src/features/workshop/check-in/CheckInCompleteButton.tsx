import { useTranslation } from 'react-i18next'

import { createCompleteCheckInAction } from '@/features/actions/page-control-actions'
import { CheckInRegistryButton } from './CheckInRegistryButton'

/** "Complete check-in" on the review step: the registry action, so Cmd+K offers it while the step is open. */
export function CheckInCompleteButton({
  orderId,
  onComplete,
  disabled,
  pending,
  describedBy,
}: {
  orderId: string
  onComplete: () => void
  disabled: boolean
  pending: boolean
  describedBy?: string
}) {
  const { t } = useTranslation('workshop')
  return (
    <CheckInRegistryButton
      createAction={createCompleteCheckInAction}
      recordId={orderId}
      enabled={!disabled}
      onRun={onComplete}
      variant="default"
      showIcon={false}
      label={pending ? t('checkIn.complete.pending') : undefined}
      className="min-h-11"
      data-testid="check-in-complete"
      aria-describedby={describedBy}
    />
  )
}
