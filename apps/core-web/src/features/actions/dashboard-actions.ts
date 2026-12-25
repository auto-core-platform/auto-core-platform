import type { TFunction } from 'i18next'
import { Plus, RotateCcw, SlidersHorizontal } from 'lucide-react'

import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type DashboardActionContext = {
  openSourcePicker?: () => void
  openCardsMenu?: () => void
  openResetConfirm?: () => void
}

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
  /** From `useCanToggleDashboardCards`: without it the page has no menu to open. */
  canToggle: boolean,
): EntityActionDefinition<Record<string, never>, DashboardActionContext> {
  return {
    id: ENTITY_ACTION_IDS.dashboardToggleCards,
    kind: 'run',
    label: t('dashboard.toggleCards'),
    icon: SlidersHorizontal,
    isAllowed: () => canToggle,
    isEnabled: () => true,
    run: (_record, context) => {
      context.openCardsMenu?.()
    },
  }
}

export function createDashboardResetWidgetsAction(
  t: TFunction<'workshop'>,
): EntityActionDefinition<Record<string, never>, DashboardActionContext> {
  return {
    id: ENTITY_ACTION_IDS.dashboardResetWidgets,
    kind: 'run',
    label: t('dashboard.resetWidgets'),
    icon: RotateCcw,
    isAllowed: () => true,
    isEnabled: () => true,
    run: (_record, context) => {
      context.openResetConfirm?.()
    },
  }
}
