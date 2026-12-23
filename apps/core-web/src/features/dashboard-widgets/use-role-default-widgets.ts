import { useEffect, useRef, useState } from 'react'
import type { Access } from '@/access/access'
import { defaultsMarkerKey, defaultsRejectedKey, defaultWidgetsForAccess, type EmployeeRole } from '@/features/dashboard-widgets/default-widget-templates'
import { hasLegacyWidgets } from '@/features/dashboard-widgets/use-dashboard-widgets'
import type { DashboardWidget } from '@/features/dashboard-widgets/types'

type TemplateInput = Omit<DashboardWidget, 'id' | 'createdAt'>

type RoleDefaultWidgetsInput = {
  access: Access
  widgets: DashboardWidget[]
  isLoading?: boolean
  isError?: boolean
  storageKey: string
  addWidget: (input: TemplateInput) => void
  /** Server mode: the server remembers per user and tenant that the templates were offered. */
  defaultsOffered?: boolean
  offerDefaults?: (templates: TemplateInput[]) => void
  /** Function of the member's employee record, delivered with the server list. */
  employeeRole?: EmployeeRole
}

/** Templates to create now; empty when the dashboard is configured or this browser already offered them. */
function templatesToCreate(access: Access, employeeRole: EmployeeRole | undefined, skip: boolean): TemplateInput[] {
  return skip ? [] : defaultWidgetsForAccess(access, employeeRole)
}

/**
 * First visit (offer not recorded yet): role defaults for an empty dashboard, once the permissions and the server
 * list are known. The server records the offer per user and tenant (AUT-2339), so whoever then removes every widget
 * keeps an empty dashboard on every device; the templates are created there in one step, in template order. A
 * browser whose pre-server widgets are still waiting for the import is not "unconfigured" either, and a device
 * that already offered them before the server remembered it only records the offer. Without an active tenant the
 * browser marker does the same job locally.
 */
export function useRoleDefaultWidgets({
  access,
  widgets,
  isLoading,
  isError,
  storageKey,
  addWidget,
  defaultsOffered,
  offerDefaults,
  employeeRole,
}: RoleDefaultWidgetsInput) {
  const markerKey = defaultsMarkerKey(storageKey)
  const [markedOnDevice] = useState(() => window.localStorage.getItem(markerKey) !== null)
  const [rejected] = useState(() => window.localStorage.getItem(defaultsRejectedKey(storageKey)) !== null)
  const handled = useRef(false)
  const pending = offerDefaults ? defaultsOffered === false && !rejected : !markedOnDevice
  const ready = pending && access.ready && !isLoading && !isError

  useEffect(() => {
    if (!ready || handled.current) return
    handled.current = true
    const templates = templatesToCreate(access, employeeRole, markedOnDevice || widgets.length > 0 || hasLegacyWidgets(storageKey))
    if (offerDefaults) return offerDefaults(templates)
    window.localStorage.setItem(markerKey, '1')
    // `addWidget` appends, so the defaults go in in template order.
    templates.forEach(addWidget)
  }, [ready, widgets.length, markerKey, markedOnDevice, storageKey, access, addWidget, offerDefaults, employeeRole])
}
