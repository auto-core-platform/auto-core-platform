import { useMemo, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import type { PageControlRecord, RunContext } from '@/features/actions/page-control-actions'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'

type ButtonRest = Omit<
  ComponentProps<typeof RegistryActionButton>,
  'action' | 'record' | 'runContext' | 'access'
>

/** A check-in page button that is one registry action (also in Cmd+K while the button is on screen). */
export function CheckInRegistryButton({
  createAction,
  recordId,
  enabled,
  onRun,
  ...buttonProps
}: {
  createAction: (t: TFunction<'workshop'>) => EntityActionDefinition<PageControlRecord, RunContext>
  recordId: string
  enabled: boolean
  onRun: () => void
} & ButtonRest) {
  const { t } = useTranslation('workshop')
  const access = useActionAccess()
  const action = useMemo(() => createAction(t), [createAction, t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(() => ({ id: recordId, enabled }), [recordId, enabled])
  const run = useStableRun(onRun)
  const runContext = useMemo(() => ({ run }), [run])
  usePublishPageActions(definitions, record, runContext, access)

  return <RegistryActionButton action={action} record={record} runContext={runContext} access={access} {...buttonProps} />
}
