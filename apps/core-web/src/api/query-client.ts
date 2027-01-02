import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { authSessionKeys } from './auth-session'
import { normalizeApiError } from './api-error'
import { isRequestTimeoutError } from './request-timeout'
import { mePermissionKeys, refetchMePermissions } from './me-permissions'
import { refreshArchivedCustomFields } from '@/components/custom-fields/archived-fields'

function isForbidden(error: unknown): boolean {
  return (error as { status?: number } | null)?.status === 403
}

/** A 403 means the cached permissions may be stale. The permission query itself is not asked again for its own 403. */
function refetchPermissionsOnForbidden(client: QueryClient, error: unknown, queryKey?: readonly unknown[]) {
  if (!isForbidden(error) || queryKey?.[0] === mePermissionKeys.all[0]) return
  void refetchMePermissions(client)
}

/** Everything cached for the member's domain data; the session and the permission answer stay. */
export function removeDomainQueries(client: QueryClient): void {
  client.removeQueries({
    predicate: (query) =>
      query.queryKey[0] !== authSessionKeys.all[0] && query.queryKey[0] !== mePermissionKeys.all[0],
  })
}

/**
 * Network and 5xx errors (and 408/429) are retried once; other 4xx answers will not change on a retry.
 * A timeout already waited the full limit: a second wait would double the time before the retry button shows.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (isRequestTimeoutError(error)) return false
  const status = normalizeApiError(error)?.status
  const retryable = status == null || status >= 500 || status === 408 || status === 429
  return retryable && failureCount < 1
}

export function createAppQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => refetchPermissionsOnForbidden(client, error, query.queryKey),
    }),
    mutationCache: new MutationCache({
      onError: (error) => {
        refetchPermissionsOnForbidden(client, error)
        refreshArchivedCustomFields(client, error)
      },
    }),
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 5, // 5 minutes
        retry: shouldRetryQuery,
      },
    },
  })
  return client
}
