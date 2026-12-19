import type { Access } from '@/access/access'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionByIdButton } from './RegistryActionButton'
import type { EntityActionDefinition } from './entity-action'

type ButtonState = { visible: boolean; reason: string | undefined }

/** Whether a registered action shows as a page button and, while disabled, why. */
function buttonState<TRecord, TRunContext>(
  actions: EntityActionDefinition<TRecord, TRunContext>[],
  actionId: string,
  record: TRecord,
  access: Access,
): ButtonState {
  const action = actions.find((candidate) => candidate.id === actionId)
  if (!action || !action.isAllowed(access)) return { visible: false, reason: undefined }
  const enabled = action.isEnabled(record)
  const mode = typeof action.whenUnavailable === 'function' ? action.whenUnavailable(record) : action.whenUnavailable
  if (!enabled && mode !== 'disable') return { visible: false, reason: undefined }
  return { visible: true, reason: enabled ? undefined : action.unavailableReason?.(record) }
}

export type RegistryActionRowProps<TRecord, TRunContext> = {
  actions: EntityActionDefinition<TRecord, TRunContext>[]
  record: TRecord
  context: TRunContext
  access: Access
  busy: boolean
  /** Prefix of the DOM ids of the reason lines. */
  reasonIdPrefix: string
}

function ActionButton<TRecord, TRunContext>({
  actionId,
  state,
  sharedReasonId,
  reasonIdPrefix,
  ...props
}: RegistryActionRowProps<TRecord, TRunContext> & { actionId: string; state: ButtonState; sharedReasonId?: string }) {
  if (!state.visible) return null
  const reasonId = sharedReasonId ?? `${reasonIdPrefix}-${actionId}`
  return (
    <div className='flex min-w-0 max-w-full flex-col gap-1'>
      <RegistryActionByIdButton
        definitions={props.actions}
        actionId={actionId}
        record={props.record}
        runContext={props.context}
        access={props.access}
        whenUnavailable='disable'
        size='sm'
        showIcon={false}
        disabled={props.busy}
        aria-describedby={disabledReasonDescribedBy(reasonId, state.reason)}
        className='min-h-11 max-sm:h-auto max-sm:whitespace-normal'
      />
      {sharedReasonId ? null : <DisabledReason id={reasonId} reason={state.reason} />}
    </div>
  )
}

/** The reason every visible button of the row shares (e.g. no connection), so it is shown once; otherwise undefined. */
function sharedReason(states: ButtonState[]): string | undefined {
  const visible = states.filter((state) => state.visible)
  if (visible.length < 2) return undefined
  const first = visible[0].reason
  return first && visible.every((state) => state.reason === first) ? first : undefined
}

/**
 * A row of registered actions as page buttons. A permitted but unavailable action shows its reason right under the
 * button; a reason all visible buttons share is shown once for the row.
 */
export function RegistryActionRow<TRecord, TRunContext>({
  ids: actionIds,
  ...props
}: RegistryActionRowProps<TRecord, TRunContext> & { ids: string[] }) {
  const states = actionIds.map((actionId) => buttonState(props.actions, actionId, props.record, props.access))
  const shared = sharedReason(states)
  const sharedId = `${props.reasonIdPrefix}-shared-${actionIds[0]}`
  return (
    <>
      {actionIds.map((actionId, index) => (
        <ActionButton key={actionId} actionId={actionId} state={states[index]} sharedReasonId={shared ? sharedId : undefined} {...props} />
      ))}
      {shared ? <DisabledReason id={sharedId} reason={shared} className='basis-full' /> : null}
    </>
  )
}
