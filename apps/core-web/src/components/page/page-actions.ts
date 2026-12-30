import { useMemo } from 'react'
import { useAccess } from '@/access/use-access'
import type { Access } from '@/access/access'
import type { GlobalSearchRecordRef } from '@/components/global-search/global-search-record-route'
import { menuEntry, type MenuEntry } from '@/components/document/DocumentMoreMenu'
import { disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { ALL_STEPS_BLOCKED } from '@/features/actions/blocked-steps'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'

/**
 * Where a step belongs. `main`: the one button that comes next. `status`: changes the state, behind the status badge.
 * `documents`: print, preview, send. `new`: starts another record from this one. `more`: everything else.
 * `beside`: the one quiet button left of the main button in the bar; where there is no room for it, it stands in "⋯".
 */
export type PageActionPlace = 'main' | 'beside' | 'status' | 'documents' | 'new' | 'more'

export type PageAction = MenuEntry & {
  place: PageActionPlace
  loading?: boolean
  /** The button waits for unsaved input. */
  pending?: boolean
  /** Why it cannot run now: one short line under the main button, the second line of a menu entry. */
  reason?: string | null
  /** The reason stands under the buttons of the title line, not in the menu entry. */
  reasonOnPage?: boolean
}

/** One step of a page: a definition of the action registry and where it belongs. */
export interface PageStep<TRecord, TContext> {
  place: PageActionPlace
  action: EntityActionDefinition<TRecord, TContext>
  /** Blocks the step with its visible reason. */
  reason?: string | null
  loading?: boolean
  /** The button waits for unsaved input. Cmd+K keeps the step, because its run saves first. */
  pending?: boolean
  /** Not known yet whether it may run, e.g. another record still loads: the button waits, and Cmd+K leaves the step out. */
  unknown?: boolean
  /** Red and last, for a step that ends something although the registry does not mark it. */
  danger?: boolean
  /** For a step the user looks for: its reason is readable without opening the menu. */
  reasonOnPage?: boolean
}

/** Id of the visible reason of a step in the title line. */
export const pageReasonId = (actionId: string) => `${actionId}-reason`

function toPageAction<TRecord, TContext>(step: PageStep<TRecord, TContext>, record: TRecord, context: TContext, access: Access): PageAction[] {
  const { place, action, loading, pending, unknown, reasonOnPage, danger = action.destructive } = step
  const reason = step.reason ?? (action.isEnabled(record) ? null : action.unavailableReason?.(record)) ?? null
  const describedBy = reasonOnPage ? disabledReasonDescribedBy(pageReasonId(action.id), reason) : undefined
  return menuEntry(action, record, context, access, { disabled: loading || pending || unknown || Boolean(reason), danger, describedBy }).map((entry) => ({
    ...entry,
    place,
    loading,
    pending,
    reason,
    reasonOnPage,
    note: entry.note ?? (reasonOnPage ? null : reason),
  }))
}

/**
 * Binds the steps of a page to its record, and offers the same steps in Cmd+K. Steps the member may not run are left
 * out; red ones and their question before running come from the registry.
 */
export function useRecordActions<TRecord extends { id: string }, TContext>(
  entity: GlobalSearchRecordRef['entity'],
  { record, context, steps, name, busy = false }: {
    record: TRecord
    context: TContext
    /** Keep it in a `useMemo`: a new list is published to Cmd+K again. */
    steps: readonly PageStep<TRecord, TContext>[]
    /** Number or name of the record in Cmd+K. */ name: string
    /** One step of the record is running: until it is done, none of these can start, and no step of the record in Cmd+K. */
    busy?: boolean
  },
): PageAction[] {
  const access = useAccess()
  const { runnable, blocked } = useMemo(() => {
    if (busy) return { runnable: [], blocked: ALL_STEPS_BLOCKED }
    const isBlocked = (step: PageStep<TRecord, TContext>) => Boolean(step.loading || step.unknown || step.reason)
    return {
      runnable: steps.filter((step) => !isBlocked(step)).map((step) => step.action),
      blocked: steps.filter(isBlocked).map((step) => step.action.id),
    }
  }, [steps, busy])
  usePublishCurrentRecordActions(entity, record, runnable, context, access, name, blocked)
  return steps.flatMap((step) => toPageAction(step, record, context, access)).map((action) => (busy ? { ...action, disabled: true, href: undefined } : action))
}

/**
 * At most one main step and one beside it: the first ones offered. A second one, a main step next to an own main button,
 * or a step beside it without room for two buttons moves to "⋯".
 */
export function placePageActions(actions: readonly PageAction[], { hasOwnMain = false, hasBeside = false } = {}) {
  const at = (place: PageActionPlace) => {
    const entries = actions.filter((action) => action.place === place)
    return [...entries.filter((entry) => !entry.danger), ...entries.filter((entry) => entry.danger)]
  }
  const mains = at('main')
  const main = hasOwnMain ? undefined : mains[0]
  const besides = at('beside')
  const beside = hasBeside ? besides[0] : undefined
  // A step that has another place anyway is not repeated in "⋯".
  const homeless = besides.filter((entry) => entry !== beside && !actions.some((other) => other !== entry && other.id === entry.id))
  const more = [...mains.filter((entry) => entry !== main), ...homeless, ...at('more')]
  const reasons = actions.filter((entry) => entry.reasonOnPage && entry.reason)
  return { main, beside, reasons, status: at('status'), documents: at('documents'), create: at('new'), more: [...more.filter((entry) => !entry.danger), ...more.filter((entry) => entry.danger)] }
}
