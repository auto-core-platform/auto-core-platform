import { Printer } from 'lucide-react'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from '@/features/actions/entity-action'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Print route of the day list; without a date the list shows today. */
export function plannerDayListHref(date?: string | null): string {
  const path = APP_ROUTE_PATHS.workshopPlannerDayList
  return date ? `${path}?${new URLSearchParams({ date }).toString()}` : path
}

/** The print button of the day list. */
export function createPlannerDayListPrintAction(
  label: string,
): EntityActionDefinition<object, Record<string, never>> {
  return {
    id: ENTITY_ACTION_IDS.workshopPlannerDayListPrint,
    kind: 'run',
    label,
    icon: Printer,
    isAllowed: () => true,
    isEnabled: () => true,
    run: () => window.print(),
  }
}
