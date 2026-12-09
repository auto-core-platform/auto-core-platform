import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toastSuccessWithUndo } from '@/lib/toast-actions'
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
      toastSuccessWithUndo(
        t('dashboard.widgetRemoved'),
        t('dashboard.undoRemoveWidget'),
        () => restoreWidget(removed, index),
        UNDO_TOAST_DURATION_MS,
      )
    },
    [widgets, removeWidget, restoreWidget, t],
  )
}
