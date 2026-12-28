import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { fetchWithAuth } from '@/api/client'
import type { components } from '@/api/generated/openapi'
import { workshopKeys } from '@/api/workshop/keys'
import { workshopEstimateKeys } from '@/api/workshop-estimates'
import { throwHttpError } from '@/lib/error-utils'

export type WorkshopEstimateDiscardPreview = components['schemas']['WorkshopEstimateDiscardPreviewDto']
export type DiscardWorkshopEstimateResult = components['schemas']['DiscardWorkshopEstimateResponseDto']
export type CopyWorkshopEstimateResult = components['schemas']['CopyWorkshopEstimateResponseDto']

const estimatesApi = '/api/workshop/estimates'

async function readJson<T>(response: Response): Promise<T> {
  if (!response.ok) await throwHttpError(response)
  return (await response.json()) as T
}

const jsonPost = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
})

const refresh = (queryClient: QueryClient) =>
  Promise.all([
    queryClient.invalidateQueries({ queryKey: workshopEstimateKeys.all }),
    queryClient.invalidateQueries({ queryKey: workshopKeys.all }),
  ])

/** AUT-3893: whether the empty order of this draft can be cancelled with it. */
export function useDiscardEstimatePreview(versionId: string) {
  return useQuery({
    queryKey: [...workshopEstimateKeys.all, 'discard-preview', versionId],
    queryFn: async () =>
      readJson<WorkshopEstimateDiscardPreview>(await fetchWithAuth(`${estimatesApi}/${versionId}/discard`)),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  })
}

export function useDiscardEstimate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop.estimate.discard'],
    mutationFn: async ({ versionId, cancelEmptyOrder }: { versionId: string; cancelEmptyOrder: boolean }) =>
      readJson<DiscardWorkshopEstimateResult>(
        await fetchWithAuth(`${estimatesApi}/${versionId}/discard`, jsonPost({ cancelEmptyOrder })),
      ),
    // Not awaited: the refetch removes the discarded row, which would drop the caller's success callback.
    onSettled: () => void refresh(queryClient),
  })
}

export function useCopyEstimate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['workshop.estimate.copy'],
    mutationFn: async ({ versionId, ...body }: { versionId: string; customerId: string; vehicleId: string }) =>
      readJson<CopyWorkshopEstimateResult>(await fetchWithAuth(`${estimatesApi}/${versionId}/copy`, jsonPost(body))),
    onSettled: () => void refresh(queryClient),
  })
}
