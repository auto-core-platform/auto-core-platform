import { useQuery } from '@tanstack/react-query'
import { cardRequestInit } from '@/api/card-request-timeout'
import { useAuthSession } from '@/api/auth-session'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type DashboardRevenue = components['schemas']['DashboardRevenueResponseDto']

export const dashboardRevenueKeys = {
  all: ['dashboard-revenue'] as const,
  summary: (tenantId: string | undefined) => [...dashboardRevenueKeys.all, tenantId ?? 'default'] as const,
}

/** Net revenue month to date and the same period of the previous month, over the member's sites (AUT-2862). */
export function useDashboardRevenue(enabled: boolean) {
  const tenantId = useAuthSession().data?.activeTenant?.id
  return useQuery({
    queryKey: dashboardRevenueKeys.summary(tenantId),
    enabled,
    queryFn: async ({ signal }): Promise<DashboardRevenue> => {
      const response = await fetchWithAuth('/api/finance/dashboard-revenue', cardRequestInit(signal, { cardTimeout: true }))
      if (!response.ok) throw new Error('Dashboard revenue could not be loaded')
      return response.json() as Promise<DashboardRevenue>
    },
  })
}
