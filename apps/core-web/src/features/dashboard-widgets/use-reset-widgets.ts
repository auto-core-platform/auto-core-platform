import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'

import type { Access } from '@/access/access'
import { defaultWidgetsForAccess } from '@/features/dashboard-widgets/default-widget-templates'
import { useDashboardWidgets } from '@/features/dashboard-widgets/DashboardWidgetsProvider'
import { generateId } from '@/lib/id'
import { toastSuccessWithUndo } from '@/lib/toast-actions'

const UNDO_TOAST_DURATION_MS = 8000

/** Puts the member's role templates back, in template order, and offers to undo that. */
export function useResetWidgets(access: Access) {
  const { t } = useTranslation('common')
  const { t: tw } = useTranslation('workshop')
  const { widgets, replaceWidgets, employeeRole } = useDashboardWidgets()

  return useCallback(async () => {
    const previous = widgets
    const base = Date.now()
    const templates = defaultWidgetsForAccess(access, employeeRole).map((input, index) => ({
      ...input,
      id: generateId(),
      createdAt: new Date(base + index).toISOString(),
    }))
    if (!(await replaceWidgets(templates, false, tw('dashboard.resetWidgetsFailed')))) return
    toastSuccessWithUndo(
      tw('dashboard.widgetsReset'),
      t('dashboard.undoRemoveWidget'),
      () => void replaceWidgets(previous, true, tw('dashboard.restoreWidgetsFailed')),
      UNDO_TOAST_DURATION_MS,
    )
  }, [access, employeeRole, widgets, replaceWidgets, t, tw])
}
