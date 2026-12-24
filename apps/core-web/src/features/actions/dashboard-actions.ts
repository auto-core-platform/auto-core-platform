import type { TFunction } from 'i18next'
import { Plus, RotateCcw } from 'lucide-react'

import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type DashboardActionContext = { openSourcePicker?: () => void; openResetConfirm?: () => void }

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
