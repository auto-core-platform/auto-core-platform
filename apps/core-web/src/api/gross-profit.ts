import { useQuery } from '@tanstack/react-query'
import { useAuthSession } from '@/api/auth-session'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type GrossProfitReport = components['schemas']['GrossProfitReportDto']
export type GrossProfitRow = components['schemas']['GrossProfitRowDto']
export type GrossProfitRowKey = GrossProfitRow['row']
export type GrossProfitFigures = components['schemas']['GrossProfitFiguresDto']
export type GrossProfitDocument = components['schemas']['GrossProfitDocumentDto']

/** Empty values fall back on the server: the current month, one month, the active site. */
export type GrossProfitFilter = { month: string; range: '' | 'month' | 'ytd'; siteId: string }

export const grossProfitKeys = {
  all: ['gross-profit'] as const,
  report: (tenantId: string | null, activeSiteId: string | null, filter: GrossProfitFilter, row: string) =>
    [...grossProfitKeys.all, tenantId, activeSiteId, filter, row] as const,
}

/** The report; with `row`, also the documents behind that row. */
export function useGrossProfit(filter: GrossProfitFilter, row: GrossProfitRowKey | '' = '', enabled = true) {
  const session = useAuthSession().data
  return useQuery<GrossProfitReport>({
    queryKey: grossProfitKeys.report(session?.activeTenant?.id ?? null, session?.activeSiteId ?? null, filter, row),
    enabled,
    // Invoices are issued on other pages: every visit reads the figures again.
    refetchOnMount: 'always',
    queryFn: async ({ signal }) => {
      const params = new URLSearchParams()
      if (filter.month) params.set('month', filter.month)
      if (filter.range) params.set('range', filter.range)
      if (filter.siteId) params.set('site_id', filter.siteId)
      if (row) params.set('row', row)
      const query = params.toString()
      const response = await fetchWithAuth(`/api/finance/gross-profit${query ? `?${query}` : ''}`, { signal })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('finance:grossProfit.loadFailed'))
      }
      return response.json() as Promise<GrossProfitReport>
    },
  })
}
