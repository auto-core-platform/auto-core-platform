import { useMemo, type ComponentProps } from 'react'
import { useAccess } from '@/access/use-access'
import type { EntityActionDefinition } from './entity-action'
import type { PageControlRecord, RunContext } from './page-control-actions'
import { RegistryActionButton } from './RegistryActionButton'
import { usePublishPageActions } from './use-current-record-actions'

export type RunAction = EntityActionDefinition<PageControlRecord, RunContext>

export type RunActionButtonProps = Omit<
  ComponentProps<typeof RegistryActionButton<PageControlRecord, RunContext>>,
  'action' | 'record' | 'runContext' | 'access'
> & {
  /** Memoised by the caller: the registry publishes it. */
  action: RunAction
  enabled?: boolean
  onRun: () => void
  /** For an action that repeats per row: its own Cmd+K entry, named after the row. */
  subject?: { id: string; name: string }
}

/** A registry button that is also offered in Cmd+K while it is on screen. */
export function RunActionButton({ action, enabled = true, onRun, subject, ...buttonProps }: RunActionButtonProps) {
  const access = useAccess()
  const subjectId = subject?.id
  const subjectName = subject?.name
  const definitions = useMemo(() => {
    if (!subjectId) return [action]
    return [{ ...action, id: `${action.id}:${subjectId}`, paletteLabel: `${action.label}: ${subjectName}` }]
  }, [action, subjectId, subjectName])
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
