import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { i18n } from '@/lib/i18n'
import { parseHttpError } from '@/lib/error-utils'
import { DETAIL_PREFETCH_GC_MS, DETAIL_PREFETCH_STALE_MS } from '@/lib/intent-prefetch'
import { fetchWithAuth } from './client'
import type { CursorListQueryParams } from './cursor-list'
import type { components } from './generated/openapi'

export const inventoryCountKeys = {
  all: ['inventory-counts'] as const,
  list: () => [...inventoryCountKeys.all, 'list'] as const,
  /** Cursor chain and its capped count live under `list`, so one invalidation marks both stale. */
  cursorList: (params: CursorListQueryParams) => [...inventoryCountKeys.list(), 'cursor', params] as const,
  cappedCount: (filters: CursorListQueryParams) => [...inventoryCountKeys.list(), 'capped-count', filters] as const,
  detail: (countId: string) => [...inventoryCountKeys.all, 'detail', countId] as const,
  postingPreview: (countId: string) => [...inventoryCountKeys.all, 'posting-preview', countId] as const,
} as const

export type InventoryCount = components['schemas']['InventoryCountResponseDto']
export type InventoryCountLine = components['schemas']['InventoryCountLineResponseDto']
export type InventoryCountEntry = components['schemas']['InventoryCountEntryResponseDto']
export type CreateInventoryCountPayload = components['schemas']['CreateInventoryCountDto']
export type InventoryCountPostingPreview = components['schemas']['InventoryCountPostingPreviewDto']
export type InventoryCountStatus = InventoryCount['status']
export type InventoryCountScope = InventoryCount['scope']

const INVENTORY_COUNT_API = '/api/inventory-counts'

async function readCount(response: Response, fallback: string): Promise<InventoryCount> {
  if (!response.ok) throw await parseHttpError(response, fallback)
  return (await response.json()) as InventoryCount
}

export function inventoryCountDetailQueryOptions(countId: string) {
  return {
    queryKey: inventoryCountKeys.detail(countId),
    queryFn: async () => {
      const response = await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}`)
      if (!response.ok) throw new Error(i18n.t('inventory:inventoryCounts.errors.detailLoadFailed'))
      return (await response.json()) as InventoryCount
    },
    staleTime: DETAIL_PREFETCH_STALE_MS,
    gcTime: DETAIL_PREFETCH_GC_MS,
  }
}

export function useInventoryCount(countId: string) {
  return useQuery({ ...inventoryCountDetailQueryOptions(countId), enabled: Boolean(countId) })
}

/** What posting would book right now (server plan, read-only); fetched fresh each time the post dialog opens. */
export function useInventoryCountPostingPreview(countId: string, enabled: boolean) {
  return useQuery<InventoryCountPostingPreview>({
    queryKey: inventoryCountKeys.postingPreview(countId),
    enabled,
    staleTime: 0,
    gcTime: 0,
    queryFn: async () => {
      const response = await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}/posting-preview`)
      if (!response.ok) throw new Error(i18n.t('inventory:inventoryCounts.errors.postPreviewFailed'))
      return (await response.json()) as InventoryCountPostingPreview
    },
  })
}

async function settle(queryClient: ReturnType<typeof useQueryClient>, count: InventoryCount) {
  queryClient.setQueryData(inventoryCountKeys.detail(count.id), count)
  // The detail was just set from the response; refetching it would download every line a second time.
  await queryClient.invalidateQueries({ queryKey: inventoryCountKeys.list() })
}

export function useCreateInventoryCount() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...inventoryCountKeys.all, 'create'],
    mutationFn: async (payload: CreateInventoryCountPayload) =>
      readCount(
        await fetchWithAuth(INVENTORY_COUNT_API, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        i18n.t('inventory:inventoryCounts.errors.createFailed'),
      ),
    onSuccess: (count) => settle(queryClient, count),
  })
}

/**
 * One-off status read after a failed post; undefined on any failure. Not a refetch of the detail
 * query: that would put the page's query into error and never settles while the browser is offline.
 */
export function useReadInventoryCountStatus(countId: string) {
  const queryClient = useQueryClient()
  return async (): Promise<InventoryCountStatus | undefined> => {
    try {
      const response = await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}`)
      if (!response.ok) return undefined
      const count = (await response.json()) as InventoryCount
      queryClient.setQueryData(inventoryCountKeys.detail(countId), count)
      // Not awaited: the dialog must not wait for the list.
      void queryClient.invalidateQueries({ queryKey: inventoryCountKeys.list() })
      return count.status
    } catch {
      return undefined
    }
  }
}

export type InventoryCountAction = 'open' | 'finish' | 'complete' | 'post' | 'cancel'

/** An action, or completing with the user's decision to record uncounted lines as 0. */
export type InventoryCountActionInput = InventoryCountAction | { action: 'complete'; uncountedAsZero: true } | { action: 'cancel'; reason: string }

export function useInventoryCountAction(countId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...inventoryCountKeys.all, 'action'],
    mutationFn: async (input: InventoryCountActionInput) => {
      const action = typeof input === 'string' ? input : input.action
      const payload = typeof input === 'string' ? null : 'reason' in input ? { reason: input.reason } : { uncountedAsZero: input.uncountedAsZero }
      return readCount(
        await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}/${action}`, {
          method: 'POST',
          ...(payload ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
        }),
        i18n.t(`inventory:inventoryCounts.errors.${action}Failed`),
      )
    },
    onSuccess: (count) => settle(queryClient, count),
  })
}

export function useRequestInventoryRecount(countId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...inventoryCountKeys.all, 'recount'],
    mutationFn: async (lineIds: string[]) =>
      readCount(
        await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}/recount`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lineIds }),
        }),
        i18n.t('inventory:inventoryCounts.errors.recountFailed'),
      ),
    onSuccess: (count) => settle(queryClient, count),
  })
}

export function useWriteInventoryCountEntry(countId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...inventoryCountKeys.all, 'entry'],
    mutationFn: async (input: { lineId: string; quantity: number; countedAt?: string }) =>
      readCount(
        await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}/lines/${input.lineId}/entries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            quantity: input.quantity,
            ...(input.countedAt ? { countedAt: input.countedAt } : {}),
          }),
        }),
        i18n.t('inventory:inventoryCounts.errors.entryFailed'),
      ),
    onSuccess: (count) => settle(queryClient, count),
  })
}

export type AddInventoryCountLineInput = { catalogItemId: string; locationId: string; quantity: number }

/**
 * Adds a line the snapshot did not hold (web addition) and writes the first count in one go:
 * the server returns the count with the new line, the entry goes to that line.
 */
export function useAddInventoryCountLine(countId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...inventoryCountKeys.all, 'add-line'],
    mutationFn: async (input: AddInventoryCountLineInput) => {
      const withLine = await readCount(
        await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}/lines`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lines: [{ catalogItemId: input.catalogItemId, locationId: input.locationId, addedOnWeb: true }] }),
        }),
        i18n.t('inventory:inventoryCounts.errors.addLineFailed'),
      )
      const line = withLine.lines.find((candidate) => candidate.catalogItemId === input.catalogItemId && candidate.locationId === input.locationId)
      if (!line) throw new Error(i18n.t('inventory:inventoryCounts.errors.addLineFailed'))
      // The line exists now; a failing entry leaves it visible so the counter can enter the quantity there.
      queryClient.setQueryData(inventoryCountKeys.detail(countId), withLine)
      return readCount(
        await fetchWithAuth(`${INVENTORY_COUNT_API}/${countId}/lines/${line.id}/entries`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ quantity: input.quantity }),
        }),
        i18n.t('inventory:inventoryCounts.errors.entryFailed'),
      )
    },
    onSuccess: (count) => settle(queryClient, count),
  })
}
