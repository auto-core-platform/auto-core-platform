import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useDashboardWidgets } from '@/features/dashboard-widgets/DashboardWidgetsProvider'

const UNDO_TOAST_DURATION_MS = 8000

/** Removes a widget at once and offers an undo toast that restores it (name, filter, display, position). */
export function useRemoveWidgetWithUndo() {
  const { t } = useTranslation('common')
  const { widgets, removeWidget, restoreWidget } = useDashboardWidgets()

  return useCallback(
    (id: string) => {
      const index = widgets.findIndex((widget) => widget.id === id)
      if (index < 0) return
      const removed = widgets[index]
      removeWidget(id)
      toast(t('dashboard.widgetRemoved'), {
        duration: UNDO_TOAST_DURATION_MS,
        action: { label: t('dashboard.undoRemoveWidget'), onClick: () => restoreWidget(removed, index) },
      })
    },
    [widgets, removeWidget, restoreWidget, t],
  )
}
