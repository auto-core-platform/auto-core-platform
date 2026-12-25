import { useMemo, type ComponentProps } from 'react'
import { useAccess } from '@/access/use-access'
import type { PageControlRecord, RunContext } from '@/features/actions/page-control-actions'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useCounterTexts } from './use-counter-texts'

type CounterActionButtonProps = Omit<
  ComponentProps<typeof RegistryActionButton<PageControlRecord, RunContext>>,
  'action' | 'record' | 'runContext' | 'access'
> & {
  createAction: (t: ReturnType<typeof useCounterTexts>['t']) => EntityActionDefinition<PageControlRecord, RunContext>
  enabled?: boolean
  onRun: () => void
}

/** A counter-part button that is also offered in Cmd+K while it is on screen. */
export function CounterActionButton({ createAction, enabled = true, onRun, ...buttonProps }: CounterActionButtonProps) {
  const { t } = useCounterTexts()
  const access = useAccess()
  const definitions = useMemo(() => [createAction(t)], [createAction, t])
  const record = useMemo(() => ({ id: definitions[0].id, enabled }), [definitions, enabled])
  const context = useMemo(() => ({ run: onRun }), [onRun])
  usePublishPageActions(definitions, record, context, access)

  return (
    <RegistryActionButton
      action={definitions[0]}
      record={record}
      runContext={context}
      access={access}
      showIcon={false}
      className="min-h-11"
      {...buttonProps}
    />
  )
}
