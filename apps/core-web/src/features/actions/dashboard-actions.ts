import type { TFunction } from 'i18next'
import { Plus, SlidersHorizontal } from 'lucide-react'

import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type DashboardActionContext = { openSourcePicker?: () => void; openCardsMenu?: () => void }

export function createDashboardAddWidgetAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<Record<string, never>, DashboardActionContext> {
  return {
    id: ENTITY_ACTION_IDS.dashboardAddWidget,
    kind: 'run',
    label: t('dashboard.addWidget'),
    icon: Plus,
    isAllowed: () => true,
    isEnabled: () => true,
    run: (_record, context) => {
      context.openSourcePicker?.()
    },
  }
}

export function createDashboardToggleCardsAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<Record<string, never>, DashboardActionContext> {
  return {
    id: ENTITY_ACTION_IDS.dashboardToggleCards,
    kind: 'run',
    label: t('dashboard.toggleCards'),
    icon: SlidersHorizontal,
    isAllowed: () => true,
    isEnabled: () => true,
    run: (_record, context) => {
      context.openCardsMenu?.()
    },
  }
}
