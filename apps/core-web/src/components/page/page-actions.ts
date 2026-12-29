import { useMemo } from 'react'
import { useAccess } from '@/access/use-access'
import type { Access } from '@/access/access'
import type { GlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import { menuEntry, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'

/**
 * Where a step belongs. `main`: the one button that comes next. `status`: changes the state, behind the status badge.
 * `documents`: print, preview, send. `new`: starts another record from this one. `more`: everything else.
 */
export type PageActionPlace = 'main' | 'status' | 'documents' | 'new' | 'more'

export type PageAction = MenuEntry & {
  place: PageActionPlace
  loading?: boolean
  /** Why it cannot run now: one short line under the main button, the second line of a menu entry. */
  reason?: string | null
}

/** One step of a page: a definition of the action registry and where it belongs. */
export interface PageStep<TRecord, TContext> {
  place: PageActionPlace
  action: EntityActionDefinition<TRecord, TContext>
  /** Blocks the step with its visible reason. */
  reason?: string | null
  loading?: boolean
}

function toPageAction<TRecord, TContext>(step: PageStep<TRecord, TContext>, record: TRecord, context: TContext, access: Access): PageAction[] {
  const { place, action, loading } = step
  const reason = step.reason ?? (action.isEnabled(record) ? null : action.unavailableReason?.(record)) ?? null
  return menuEntry(action, record, context, access, { disabled: loading || Boolean(reason), danger: action.destructive }).map((entry) => ({
    ...entry,
    place,
    loading,
    reason,
    note: entry.note ?? reason,
  }))
}

/**
 * Binds the steps of a page to its record, and offers the same steps in Cmd+K. Steps the member may not run are left
 * out; red ones and their question before running come from the registry.
 */
export function useRecordActions<TRecord extends { id: string }, TContext>(
  entity: GlobalSearchRecordRef['entity'],
  { record, context, steps, name }: {
    record: TRecord
    context: TContext
    /** Keep it in a `useMemo`: a new list is published to Cmd+K again. */
    steps: readonly PageStep<TRecord, TContext>[]
    /** Number or name of the record in Cmd+K. */ name: string
  },
): PageAction[] {
  const access = useAccess()
  const runnable = useMemo(() => steps.filter((step) => !step.loading && !step.reason).map((step) => step.action), [steps])
  usePublishCurrentRecordActions(entity, record, runnable, context, access, name)
  return steps.flatMap((step) => toPageAction(step, record, context, access))
}

/** At most one main step: the first one offered. A second one, or one beside an own main button, moves to "⋯". */
export function placePageActions(actions: readonly PageAction[], hasOwnMain = false) {
  const at = (place: PageActionPlace) => {
    const entries = actions.filter((action) => action.place === place)
    return [...entries.filter((entry) => !entry.danger), ...entries.filter((entry) => entry.danger)]
  }
  const mains = at('main')
  const main = hasOwnMain ? undefined : mains[0]
  const more = [...mains.filter((entry) => entry !== main), ...at('more')]
  return { main, status: at('status'), documents: at('documents'), create: at('new'), more: [...more.filter((entry) => !entry.danger), ...more.filter((entry) => entry.danger)] }
}
