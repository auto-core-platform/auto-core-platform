import { useQuery } from '@tanstack/react-query'
import { useAuthSession } from '@/api/auth-session'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type RevenueStatement = components['schemas']['RevenueStatementDto']
export type RevenueDocumentRow = components['schemas']['RevenueDocumentRowDto']

/** Empty values fall back on the server: today and the active site. */
export type RevenueStatementFilter = { from: string; to: string; siteId: string }

export const revenueStatementKeys = {
  all: ['revenue-statement'] as const,
  statement: (tenantId: string | null, activeSiteId: string | null, filter: RevenueStatementFilter) =>
    [...revenueStatementKeys.all, tenantId, activeSiteId, filter] as const,
}

export function useRevenueStatement(filter: RevenueStatementFilter, enabled: boolean) {
  const session = useAuthSession().data
  return useQuery<RevenueStatement>({
    queryKey: revenueStatementKeys.statement(session?.activeTenant?.id ?? null, session?.activeSiteId ?? null, filter),
    enabled,
    // Invoices are issued on other pages: every visit reads the figures again.
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams()
      if (filter.from) params.set('from', filter.from)
      if (filter.to) params.set('to', filter.to)
      if (filter.siteId) params.set('site_id', filter.siteId)
      const query = params.toString()
      const response = await fetchWithAuth(`/api/finance/revenue-report${query ? `?${query}` : ''}`, { signal })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:revenue.loadFailed'))
      }
      return response.json() as Promise<RevenueStatement>
    },
  })
}
