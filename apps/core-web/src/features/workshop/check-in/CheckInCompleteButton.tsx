import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createCompleteCheckInAction } from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'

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
  const access = useActionAccess()
  const action = useMemo(() => createCompleteCheckInAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: orderId, enabled: !disabled }), [orderId, disabled])
  const run = useStableRun(onComplete)
  const runContext = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, runContext, access)

  return (
    <RegistryActionButton
      action={action}
      record={record}
      runContext={runContext}
      access={access}
      variant="default"
      showIcon={false}
      label={pending ? t('checkIn.complete.pending') : undefined}
      className="min-h-11"
      data-testid="check-in-complete"
      aria-describedby={describedBy}
    />
  )
}
