import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { useChangeTaskStatus } from '@/features/actions/use-change-task-status'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createFinishOrderAction } from '@/features/workshop/finish-order-action'

/** AUT-3886: sends a done task as done again, which asks what is still open and completes the order. */
export function FinishPendingAction({ orderId, orderLabel, taskId }: { orderId: string; orderLabel: string; taskId: string }) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const changeTaskStatus = useChangeTaskStatus()
  const action = useMemo(() => createFinishOrderAction(t('nextStep.finishPendingAction')), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: orderId }), [orderId])
  const runContext = useMemo(
    () => ({ finishOrder: () => changeTaskStatus(orderId, taskId, 'DONE', 'DONE') }),
    [changeTaskStatus, orderId, taskId],
  )
  usePublishCurrentRecordActions('workshop_order', record, definitions, runContext, access, orderLabel)
  return (
    <RegistryActionButton action={action} record={record} runContext={runContext} access={access} variant="link" size="sm" showIcon={false} className="h-auto min-h-11 px-0 md:min-h-0" />
  )
}
