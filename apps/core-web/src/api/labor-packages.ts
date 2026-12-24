import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'
import { laborKeys } from './labor'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop'

export type LaborPackage = components['schemas']['LaborPackageResponseDto']
export type ApplicableLaborPackage = components['schemas']['ApplicableLaborPackageDto']
export type CreateLaborPackagePayload = components['schemas']['CreateLaborPackageDto']
export type LaborPackageVersionPayload = components['schemas']['LaborPackageVersionInputDto']
export type UpdateLaborPackagePayload = components['schemas']['UpdateLaborPackageDto']
type AddTaskPackageResponse = components['schemas']['AddWorkshopTaskPackageResponseDto']

const PACKAGES_API = '/api/labor/packages'
const json = { 'Content-Type': 'application/json' }

export const laborPackageKeys = {
  all: [...laborKeys.all, 'packages'] as const,
  list: (includeInactive: boolean) => [...laborPackageKeys.all, 'list', includeInactive] as const,
  applicable: (vehicleId: string, search: string) => [...laborPackageKeys.all, 'applicable', vehicleId, search] as const,
}

export function useLaborPackages(includeInactive: boolean) {
  return useInfiniteQuery({
    queryKey: laborPackageKeys.list(includeInactive),
    initialPageParam: '',
    queryFn: ({ pageParam }) =>
      fetchJsonWithAuth<{ items: LaborPackage[]; nextCursor: string | null }>(
        `${PACKAGES_API}?includeInactive=${includeInactive}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
        'Failed to fetch labor packages',
      ),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  })
}

/** Packages with a version valid today for the vehicle, one page per `fetchNextPage`. */
export function useApplicableLaborPackages(vehicleId: string | undefined, enabled: boolean, search = '') {
  return useInfiniteQuery({
    queryKey: laborPackageKeys.applicable(vehicleId ?? '', search),
    enabled: enabled && Boolean(vehicleId),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      fetchJsonWithAuth<{ items: ApplicableLaborPackage[]; hasMore: boolean }>(
        `${PACKAGES_API}/applicable?vehicleId=${encodeURIComponent(vehicleId ?? '')}${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}${pageParam ? `&offset=${pageParam}` : ''}`,
        'Failed to fetch applicable packages',
      ),
    getNextPageParam: (last, pages) => (last.hasMore ? pages.flatMap((page) => page.items).length : undefined),
  })
}

function usePackageMutation<TVars>(key: string, run: (variables: TVars) => Promise<LaborPackage>) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...laborPackageKeys.all, key],
    mutationFn: run,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: laborPackageKeys.all })
    },
  })
}

export function useCreateLaborPackage() {
  return usePackageMutation('create', (data: CreateLaborPackagePayload) =>
    fetchJsonWithAuth<LaborPackage>(PACKAGES_API, 'Failed to create labor package', {
      method: 'POST',
      headers: json,
      body: JSON.stringify(data),
    }),
  )
}

export function useUpdateLaborPackage() {
  return usePackageMutation('update', (input: { id: string; data: UpdateLaborPackagePayload }) =>
    fetchJsonWithAuth<LaborPackage>(`${PACKAGES_API}/${encodeURIComponent(input.id)}`, 'Failed to update labor package', {
      method: 'PATCH',
      headers: json,
      body: JSON.stringify(input.data),
    }),
  )
}

export function useAddLaborPackageVersion() {
  return usePackageMutation('add-version', (input: { id: string; data: LaborPackageVersionPayload }) =>
    fetchJsonWithAuth<LaborPackage>(
      `${PACKAGES_API}/${encodeURIComponent(input.id)}/versions`,
      'Failed to add package version',
      { method: 'POST', headers: json, body: JSON.stringify(input.data) },
    ),
  )
}

/** Adds the lines of a package (version valid today for the vehicle) to a task. */
export function useAddTaskPackage(orderId: string, taskId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...laborPackageKeys.all, 'add-to-task'],
    mutationFn: (packageId: string) =>
      fetchJsonWithAuth<AddTaskPackageResponse>(
        `/api/workshop/orders/${encodeURIComponent(orderId)}/tasks/${encodeURIComponent(taskId)}/package-lines`,
        'Failed to add package',
        { method: 'POST', headers: json, body: JSON.stringify({ packageId }) },
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: workshopKeys.all })
    },
  })
}
