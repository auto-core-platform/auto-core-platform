import type { TFunction } from 'i18next'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'

import { canOpenWorkshopOrder } from './action-role-predicates'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

/** What the planner header does for Heute / Zurück / Weiter; Cmd+K opens the planner with `?action=<id>`. */
export type PlannerNavContext = {
  today: () => void
  /** -1 = one day or week back, 1 = forward (the view mode sets the step). */
  page: (direction: -1 | 1) => void
}

export function createPlannerNavActions(
  t: TFunction<'workshop'>,
): EntityActionDefinition<object, PlannerNavContext>[] {
  const base = { kind: 'run', isAllowed: canOpenWorkshopOrder, isEnabled: () => true } as const
  return [
    { ...base, id: ENTITY_ACTION_IDS.plannerToday, label: t('planner.page.today'), icon: CalendarDays, run: (_r, c) => c.today() },
    { ...base, id: ENTITY_ACTION_IDS.plannerPrevious, label: t('planner.page.previous'), icon: ChevronLeft, run: (_r, c) => c.page(-1) },
    { ...base, id: ENTITY_ACTION_IDS.plannerNext, label: t('planner.page.next'), icon: ChevronRight, run: (_r, c) => c.page(1) },
  ]
}
