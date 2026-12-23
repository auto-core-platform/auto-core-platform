import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import { useActionAccess } from '@/features/actions/use-action-access'
import { createDashboardWidgetRemoveAction } from '@/features/actions/page-control-actions'
import { usePublishPageActions } from '@/features/actions/use-current-record-actions'
import { useStableRun } from '@/features/actions/use-stable-run'
import { useRemoveWidgetWithUndo } from './use-remove-widget-with-undo'
import { resolveDashboardWidgetDisplayName } from './widget-display-name'
import type { DashboardWidget, DashboardWidgetTableSource } from './types'

/** One line per widget on screen; widgets that share a name also carry their position. */
function distinctWidgetLines(
  widgets: readonly DashboardWidget[],
  sourcesByKey: Record<string, DashboardWidgetTableSource>,
  t: TFunction<'common'>,
) {
  const names = widgets.map((widget) => {
    const source = sourcesByKey[widget.sourceKey]
    return source ? resolveDashboardWidgetDisplayName(widget, source, t) : widget.name
  })
  return widgets.map((widget, index) => {
    const name = names[index]
    const shared = names.indexOf(name) !== names.lastIndexOf(name)
    return { key: widget.id, label: shared ? t('dashboard.widgetPositionName', { name, position: index + 1 }) : name }
  })
}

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
      lines: distinctWidgetLines(widgets, sourcesByKey, t),
    }),
    [widgets, sourcesByKey, t],
  )
  const remove = useStableRun(removeWidget)
  const context = useMemo(() => ({ removeLine: remove }), [remove])
  usePublishPageActions(definitions, record, context, access)
  return { definitions, record, context, access }
}

export type WidgetRemoval = ReturnType<typeof useWidgetRemoval>
