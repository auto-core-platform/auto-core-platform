import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { can, isMechanicProfile } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useRealtimeConnected } from '@/features/realtime/realtime-connection'
import { withCreditLimitReason } from '@/features/workshop/credit-limit'
import { fetchWithAuth } from '../client'
import type { components } from '../generated/openapi'
import type { WorkshopOrder } from '../types'
import { workshopKeys } from './keys'
import { WORKSHOP_API, parseErrorResponse } from './request'
import { updateWorkshopTaskOptimistic, type UpdateWorkshopTaskVariables } from './tasks'

// ─── Board API ────────────────────────────────────────────────────────────────

export type WorkshopResourcesResponse = components['schemas']['WorkshopResourcesResponseDto']
export type BoardOrder = components['schemas']['BoardOrderDto']
export type BoardCompletedOrder = components['schemas']['BoardCompletedOrderDto']
export type BoardActiveResponse = components['schemas']['BoardActiveResponseDto']
export type AssignBoardPayload = components['schemas']['AssignBoardDto']

// Derived union type from the generated enum so consumers can reference it directly
export type PartsStatus = BoardOrder['partsStatus']

export type BoardAssignmentTarget = {
  /** Second line in the assign menu: absence and free hours of a mechanic. */
  detail?: string
  kind: 'mechanic' | 'bay'
  id: string
  label: string
}

export const boardKeys = {
  all: ['workshop'] as const,
  reassign: (mechanicId?: string, date?: string) =>
    ['workshop', 'board-reassign', ...(mechanicId ? [mechanicId, date ?? 'today'] : [])] as const,
  resources: (date?: string) => (date ? ([...workshopKeys.boardResources(), date] as const) : workshopKeys.boardResources()),
  /** Without a day this is the prefix of every board day (invalidation, optimistic patches). */
  active: (date?: string) => (date ? ([...workshopKeys.boardActive(), date] as const) : workshopKeys.boardActive()),
}

/**
 * Mechanics and bays need `workshop.board.read`; without it no request is sent and the lists stay empty.
 * Mechanic-mode sessions (TECH) may only call @MechanicAccessible endpoints, so they never request it either (AUT-1496).
 */
export function useWorkshopResources(date?: string) {
  const access = useAccess()
  return useQuery<WorkshopResourcesResponse>({
    enabled: can(access, 'workshop.board.read') && !isMechanicProfile(access),
    queryKey: boardKeys.resources(date),
    queryFn: async () => {
      const query = date ? `?date=${encodeURIComponent(date)}` : ''
      const response = await fetchWithAuth(`${WORKSHOP_API}/resources${query}`)
      if (!response.ok) throw new Error('Failed to fetch workshop resources')
      return response.json()
    },
  })
}

/** Without a live connection nothing announces changes, so the board asks again this often. */
export const BOARD_OFFLINE_POLL_MS = 60_000

/**
 * `date` (YYYY-MM-DD, Europe/Vienna) picks the board day; the server defaults to today. `includeDone` adds orders
 * finished that day (status view) and has its own cache entry under the same prefix.
 */
export function useBoardActive(date?: string, includeDone = false) {
  const connected = useRealtimeConnected()
  return useQuery<BoardActiveResponse>({
    queryKey: includeDone ? [...boardKeys.active(date), 'with-done'] : boardKeys.active(date),
    queryFn: async () => {
      const params = new URLSearchParams()
      if (date) params.set('date', date)
      if (includeDone) params.set('includeDone', 'true')
      const query = params.size > 0 ? `?${params.toString()}` : ''
      const response = await fetchWithAuth(`${WORKSHOP_API}/board/active${query}`)
      if (!response.ok) throw new Error('Failed to fetch active board')
      return response.json()
    },
    placeholderData: keepPreviousData,
    // Coming back from an order must show the user's own change, also without a live connection.
    refetchOnMount: 'always',
    refetchInterval: connected ? false : BOARD_OFFLINE_POLL_MS,
  })
}

/**
 * Server-confirmed (ADR-0036 R1): bay and mechanic availability is validated on the server, so nothing is patched
 * before it answers. The caller shows pending on the card and the target column.
 */
export function useAssignBoard() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...boardKeys.active(), 'assign'],
    mutationFn: (payload: AssignBoardPayload) =>
      withCreditLimitReason(async (credit) => {
        const response = await fetchWithAuth(`${WORKSHOP_API}/board/assign`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, ...credit }),
        })
        if (!response.ok) throw await parseErrorResponse(response, 'Failed to assign board')
        return response.json()
      }),
    onSuccess: (
      updated: Partial<BoardOrder> & { id?: string; stagingLocationId?: string | null; updatedAt?: string; bayNextBookedAt?: string | null },
    ) => {
      if (!updated?.id) return
      queryClient.setQueryData<WorkshopOrder>(workshopKeys.detail(updated.id), (current) => {
        if (!current) return current
        return {
          ...current,
          ...(updated.status !== undefined && { status: updated.status }),
          ...(updated.mechanicId !== undefined && {
            mechanicId: updated.mechanicId,
            mechanic_id: updated.mechanicId,
          }),
          ...(updated.bayId !== undefined && {
            bayId: updated.bayId,
            bay_id: updated.bayId,
          }),
          ...(updated.stagingLocationId !== undefined && {
            stagingLocationId: updated.stagingLocationId,
            staging_location_id: updated.stagingLocationId,
          }),
          ...(updated.updatedAt !== undefined && { updatedAt: updated.updatedAt }),
        }
      })
      queryClient.setQueriesData<BoardActiveResponse>({ queryKey: boardKeys.active() }, (current) => {
        if (!current) return current
        return {
          ...current,
          data: current.data.map((order) =>
            order.id === updated.id
              ? {
                  ...order,
                  ...(updated.status !== undefined && { status: updated.status }),
                  ...(updated.mechanicId !== undefined && { mechanicId: updated.mechanicId }),
                  ...(updated.bayId !== undefined && { bayId: updated.bayId }),
                  ...(updated.stagingLocationId !== undefined && {
                    stagingLocationId: updated.stagingLocationId,
                  }),
                  ...(updated.updatedAt !== undefined && { updatedAt: updated.updatedAt }),
                }
              : order,
          ),
        }
      })
    },
    onSettled: (_response, _error, { orderId }) => {
      void queryClient.invalidateQueries({ queryKey: boardKeys.active() })
      void queryClient.invalidateQueries({ queryKey: boardKeys.reassign() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.orders() })
      void queryClient.invalidateQueries({ queryKey: workshopKeys.planner() })
      // A pending optimistic task-status patch on this detail settles it itself; a refetch now would overwrite that patch.
      const taskPatchPending = queryClient.isMutating({
        mutationKey: updateWorkshopTaskOptimistic.mutationKey,
        predicate: (mutation) => (mutation.state.variables as UpdateWorkshopTaskVariables).orderId === orderId,
      })
      if (taskPatchPending === 0) {
        void queryClient.invalidateQueries({ queryKey: workshopKeys.detail(orderId) })
      }
    },
  })
}

export type ReassignBoardPreview = components['schemas']['ReassignBoardPreviewDto']
export type ReassignBoardMove = components['schemas']['ReassignBoardMoveDto']

/** Orders of an absent mechanic within the booked absence, with a proposal (AUT-3753). */
export function useBoardReassignPreview(mechanicId: string, date?: string) {
  return useQuery<ReassignBoardPreview>({
    queryKey: boardKeys.reassign(mechanicId, date),
    queryFn: async () => {
      const params = new URLSearchParams({ mechanicId })
      if (date) params.set('date', date)
      const response = await fetchWithAuth(`${WORKSHOP_API}/board/reassign?${params.toString()}`)
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to load reassignment')
      return response.json()
    },
  })
}

/** All moves are saved together or not at all; the error body names the failing order. */
export function useReassignBoard() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...boardKeys.active(), 'reassign'],
    mutationFn: async (moves: ReassignBoardMove[]) => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/board/reassign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ moves }),
      })
      if (!response.ok) throw await parseErrorResponse(response, 'Failed to reassign orders')
      return response.json()
    },
    onSettled: () => {
      for (const queryKey of [boardKeys.active(), boardKeys.reassign(), workshopKeys.orders(), workshopKeys.planner()]) {
        void queryClient.invalidateQueries({ queryKey })
      }
    },
  })
}
