import * as React from 'react'

export type DashboardWidgetsScope = {
  userKey: string
  /** Null for a session without an active tenant: its widgets stay on this device. */
  tenantId: string | null
}

export const DashboardWidgetsScopeContext = React.createContext<DashboardWidgetsScope | null>(null)

type DashboardWidgetsProviderProps = {
  userKey: string
  tenantId?: string | null
  children: React.ReactNode
}

/**
 * Tells the widget hook whose widgets to show. Kept tiny on purpose: the app shell imports it at startup, the store
 * itself (`use-dashboard-widgets`) only loads with the pages that use widgets.
 */
export function DashboardWidgetsProvider({ userKey, tenantId = null, children }: DashboardWidgetsProviderProps) {
  const scope = React.useMemo(() => ({ userKey, tenantId }), [userKey, tenantId])
  return <DashboardWidgetsScopeContext.Provider value={scope}>{children}</DashboardWidgetsScopeContext.Provider>
}
