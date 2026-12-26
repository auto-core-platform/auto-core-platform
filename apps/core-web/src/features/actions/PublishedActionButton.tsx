import { useMemo, type ComponentProps } from 'react'
import { useAccess } from '@/access/use-access'
import type { EntityActionDefinition } from './entity-action'
import type { PageControlRecord, RunContext } from './page-control-actions'
import { RegistryActionButton } from './RegistryActionButton'
import { usePublishPageActions } from './use-current-record-actions'

export type PublishedActionButtonProps<T> = Omit<
  ComponentProps<typeof RegistryActionButton<PageControlRecord, RunContext>>,
  'action' | 'record' | 'runContext' | 'access'
> & {
  createAction: (t: T) => EntityActionDefinition<PageControlRecord, RunContext>
  enabled?: boolean
  onRun: () => void
  /** For an action that repeats per part: its own Cmd+K entry, named after the part. */
  subject?: { id: string; name: string }
}

/** A page button that is also offered in Cmd+K while it is on screen; `t` labels the action. */
export function PublishedActionButton<T>({ t, createAction, enabled = true, onRun, subject, ...buttonProps }: PublishedActionButtonProps<T> & { t: T }) {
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
