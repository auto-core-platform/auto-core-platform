import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import { createDashboardWidgetRemoveAction } from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { useRemoveWidgetWithUndo } from './use-remove-widget-with-undo'
import { resolveDashboardWidgetDisplayName } from './widget-display-name'
import type { DashboardWidget, DashboardWidgetTableSource } from './types'

/** "Remove widget" of the dashboard as one registry action with a child per widget on screen (X buttons and Cmd+K). */
export function useWidgetRemoval(
  widgets: readonly DashboardWidget[],
  sourcesByKey: Record<string, DashboardWidgetTableSource>,
) {
  const { t } = useTranslation('common')
  const removeWidget = useRemoveWidgetWithUndo()
  const access = useActionAccess()
  const action = useMemo(() => createDashboardWidgetRemoveAction(t), [t])
  const definitions = useMemo(() => [action], [action])
  const record = useMemo(
    () => ({
      id: 'dashboard',
      lines: widgets.map((widget) => {
        const source = sourcesByKey[widget.sourceKey]
        return { key: widget.id, label: source ? resolveDashboardWidgetDisplayName(widget, source, t) : widget.name }
      }),
    }),
    [widgets, sourcesByKey, t],
  )
  const remove = useStableRun(removeWidget)
  const context = useMemo(() => ({ removeLine: remove }), [remove])
  usePublishPageActions(definitions, record, context, access)
  return { definitions, record, context, access }
}

export type WidgetRemoval = ReturnType<typeof useWidgetRemoval>
