import { useQuery } from '@tanstack/react-query'
import { useScopeContextDigest, useScopeContextQuarantined, useScopeContextReady } from '@/auth/use-scope-context-digest'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

export type RecapitulativeStatementRow = components['schemas']['RecapitulativeStatementRowDto']

export const recapitulativeStatementKeys = {
  list: (fromMonth: string, toMonth: string, scope: string) =>
    ['recapitulative-statement', fromMonth, toMonth, scope] as const,
}

/** AUT-3330: the Zusammenfassende Meldung of the months `fromMonth` to `toMonth` (YYYY-MM). */
export function useRecapitulativeStatement(fromMonth: string, toMonth: string) {
  const digest = useScopeContextDigest()
  const ready = useScopeContextReady()
  const quarantined = useScopeContextQuarantined()
  return useQuery({
    queryKey: recapitulativeStatementKeys.list(fromMonth, toMonth, digest ?? 'default'),
    enabled: ready && !quarantined && fromMonth !== '' && toMonth !== '',
    queryFn: async () => {
      const query = new URLSearchParams({ fromMonth, toMonth })
      const response = await fetchWithAuth(`/api/finance/recapitulative-statement?${query}`)
      if (!response.ok) await throwHttpError(response, i18n.t('finance:recapitulativeStatement.failed'))
      return ((await response.json()) as components['schemas']['RecapitulativeStatementDto']).rows
    },
  })
}
