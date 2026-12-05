import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { authSessionKeys } from './auth-session'
import { mePermissionKeys, refetchMePermissions } from './me-permissions'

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

export function createAppQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({
      onError: (error, query) => refetchPermissionsOnForbidden(client, error, query.queryKey),
    }),
    mutationCache: new MutationCache({
      onError: (error) => refetchPermissionsOnForbidden(client, error),
    }),
    defaultOptions: {
      queries: {
        staleTime: 1000 * 60 * 5, // 5 minutes
        retry: 1,
      },
    },
  })
  return client
}
