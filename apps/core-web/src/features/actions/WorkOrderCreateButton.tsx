import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from './RegistryActionButton'
import { createWorkOrderCreateAction } from './page-control-actions'
import { usePublishPageActions } from './use-current-record-actions'
import { useStableRun } from './use-stable-run'

const NO_RECORD = {}

/** "New work order" of the order list, its empty state and the planner: one registry action, also in Cmd+K. */
export function WorkOrderCreateButton({
  openCreate,
  label,
  className,
  showIcon = true,
}: {
  openCreate: () => void
  label?: string
  className?: string
  showIcon?: boolean
}) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const action = useMemo(() => createWorkOrderCreateAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const stableOpen = useStableRun(openCreate)
  const runContext = useMemo(() => ({ openCreate: stableOpen }), [stableOpen])
  usePublishPageActions(definitions, NO_RECORD, runContext, access)

  return (
    <RegistryActionButton
      action={action}
      record={NO_RECORD}
      runContext={runContext}
      access={access}
      variant="default"
      label={label}
      showIcon={showIcon}
      className={className}
    />
  )
}
