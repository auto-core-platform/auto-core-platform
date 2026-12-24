import { useQuery } from '@tanstack/react-query'
import { useScopeContextDigest } from '@/auth/use-scope-context-digest'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { receivablesKeys } from './receivables'

export type DunningDueSummary = components['schemas']['DunningDueSummaryDto']

/** Notices due today on the caller's sites. */
export function useDunningDueSummary() {
  const digest = useScopeContextDigest()
  return useQuery<DunningDueSummary>({
    queryKey: receivablesKeys.dunningDue(digest),
    queryFn: async ({ signal }) => {
      const response = await fetchWithAuth('/api/finance/dunning/due-summary', { signal })
      if (!response.ok) await throwHttpError(response, i18n.t('common:dashboard.loadWidgetFailed'))
      return (await response.json()) as DunningDueSummary
    },
  })
}
