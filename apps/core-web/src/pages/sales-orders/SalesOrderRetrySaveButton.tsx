import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { createSalesOrderRetrySaveAction } from '@/features/actions/page-control-actions'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'

/** Sends the lines again after a failed save (page button and Cmd+K). Rendered only while the save has failed. */
export function SalesOrderRetrySaveButton({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('sales')
  const access = useActionAccess()
  const action = useMemo(() => createSalesOrderRetrySaveAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: 'retry', enabled: true }), [])
  const run = useStableRun(onRetry)
  const context = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, context, access)
  return (
    <RegistryActionButton
      action={action}
      record={record}
      runContext={context}
      access={access}
      variant="outline"
      size="sm"
      className="min-h-11"
    />
  )
}
