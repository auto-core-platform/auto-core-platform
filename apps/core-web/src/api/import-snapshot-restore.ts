import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { components } from '@/api/generated/openapi'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { importKeys } from './imports'
import { legacyOpenItemKeys } from './useLegacyOpenItems'

export type OpenItemRestorePreview = components['schemas']['OpenItemRestoreResponseDto']

const restoreUrl = (jobId: string) => `/api/imports/${jobId}/restore-previous`

/** Current and previous open item snapshot of the legal entity behind an import job. */
export function useOpenItemRestorePreview(jobId: string | null) {
  return useQuery<OpenItemRestorePreview>({
    queryKey: importKeys.restorePreview(jobId),
    enabled: Boolean(jobId),
    staleTime: 0,
    // A later dialog must never start from the state of an earlier one.
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      const response = await fetchWithAuth(restoreUrl(jobId as string))
      if (!response.ok) {
        await throwHttpError(response, i18n.t('settings:dataImport.restore.loadFailed'))
      }
      return response.json() as Promise<OpenItemRestorePreview>
    },
  })
}

export function useRestoreOpenItemSnapshot() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...importKeys.all, 'restore-previous'],
    mutationFn: async ({ jobId, previousRunId }: { jobId: string; previousRunId: string }) => {
      const response = await fetchWithAuth(restoreUrl(jobId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previousRunId }),
      })
      if (!response.ok) {
        await throwHttpError(response, i18n.t('settings:dataImport.restore.failed'))
      }
      return response.json() as Promise<OpenItemRestorePreview>
    },
    // Not awaited: the caller closes the dialog right away. The restored job is no longer current, so
    // refetching its still mounted preview would answer 409 and report a finished restore as a failure.
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: importKeys.all,
        predicate: (query) => query.queryKey[1] !== importKeys.restorePreview(null)[1],
      })
      void queryClient.invalidateQueries({ queryKey: legacyOpenItemKeys.all })
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: importKeys.all })
      void queryClient.invalidateQueries({ queryKey: legacyOpenItemKeys.all })
    },
  })
}
