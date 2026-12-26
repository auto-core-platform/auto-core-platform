import { useQuery } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { readScopedOffset, scopedOffsetKey, useOffsetScopeGate } from './offset-scope-gate'
import type { components } from './generated/openapi'

export type RecapitulativeStatementRow = components['schemas']['RecapitulativeStatementRowDto']

export const recapitulativeStatementKeys = {
  all: ['recapitulative-statement'] as const,
  list: (fromMonth: string, toMonth: string) => [...recapitulativeStatementKeys.all, fromMonth, toMonth] as const,
}

/** AUT-3330: the Zusammenfassende Meldung of the months `fromMonth` to `toMonth` (YYYY-MM). */
export function useRecapitulativeStatement(fromMonth: string, toMonth: string) {
  const scope = useOffsetScopeGate(recapitulativeStatementKeys.all)
  const query = useQuery({
    queryKey: scopedOffsetKey(recapitulativeStatementKeys.list(fromMonth, toMonth), scope.digest),
    enabled: scope.enabled && fromMonth !== '' && toMonth !== '',
    queryFn: () =>
      readScopedOffset(scope.digest, async () => {
        const params = new URLSearchParams({ fromMonth, toMonth })
        const response = await fetchWithAuth(`/api/finance/recapitulative-statement?${params}`)
        if (!response.ok) await throwHttpError(response, i18n.t('finance:recapitulativeStatement.failed'))
        return ((await response.json()) as components['schemas']['RecapitulativeStatementDto']).rows
      }),
  })
  // Rows of another scope are not shown while the scope client holds lists.
  return { ...query, data: scope.hidden ? undefined : query.data }
}
