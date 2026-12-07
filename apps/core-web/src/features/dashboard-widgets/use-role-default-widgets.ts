import { useEffect, useRef, useState } from 'react'
import type { Access } from '@/access/access'
import { defaultsMarkerKey, defaultWidgetsForAccess } from '@/features/dashboard-widgets/default-widget-templates'
import { hasLegacyWidgets } from '@/features/dashboard-widgets/use-dashboard-widgets'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

type RoleDefaultWidgetsInput = {
  access: Access
  widgets: DashboardWidget[]
  isLoading?: boolean
  isError?: boolean
  storageKey: string
  addWidget: (input: Omit<DashboardWidget, 'id' | 'createdAt'>) => void
}

/**
 * First visit (no marker yet): role defaults for an empty dashboard, once the permissions and the server list are
 * known. Existing users with an empty list get them once too; whoever then removes every widget keeps an empty
 * dashboard. A browser whose pre-server widgets are still waiting for the import is not "unconfigured" either.
 */
export function useRoleDefaultWidgets({ access, widgets, isLoading, isError, storageKey, addWidget }: RoleDefaultWidgetsInput) {
  const markerKey = defaultsMarkerKey(storageKey)
  const [defaultsPending] = useState(() => window.localStorage.getItem(markerKey) === null)
  const seeded = useRef(false)

  useEffect(() => {
    if (!defaultsPending || !access.ready || seeded.current || isLoading || isError) return
    seeded.current = true
    window.localStorage.setItem(markerKey, '1')
    if (widgets.length > 0 || hasLegacyWidgets(storageKey)) return
    // `addWidget` prepends, so the defaults go in reversed to keep the template order.
    defaultWidgetsForAccess(access).reverse().forEach(addWidget)
  }, [defaultsPending, isLoading, isError, widgets.length, markerKey, storageKey, access, addWidget])
}