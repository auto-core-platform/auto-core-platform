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
  /** For an action that repeats per part: its own Cmd+K entry, named after the part. */
  subject?: { id: string; name: string }
}

/** A counter-part button that is also offered in Cmd+K while it is on screen. */
export function CounterActionButton({ createAction, enabled = true, onRun, subject, ...buttonProps }: CounterActionButtonProps) {
  const { t } = useCounterTexts()
  const access = useAccess()
  const subjectId = subject?.id
  const subjectName = subject?.name
  const definitions = useMemo(() => {
    const action = createAction(t)
    if (!subjectId) return [action]
    return [{ ...action, id: `${action.id}:${subjectId}`, paletteLabel: `${action.label}: ${subjectName}` }]
  }, [createAction, t, subjectId, subjectName])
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
