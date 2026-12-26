import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { throwApiResponseError } from '../api-error'
import { fetchWithAuth } from '../client'
import type { components } from '../generated/openapi'
import { workshopKeys } from './keys'
import { WORKSHOP_API } from './request'

/** AUT-4621: the customer takes the car along while the order stays open. */
export type CarAwayState = components['schemas']['CarAwayStateDto']
export type CarAwayVisit = components['schemas']['CarAwayVisitDto']
export type TakeCarAwayPayload = components['schemas']['TakeCarAwayDto']
export type CarArrivalPayload = components['schemas']['CarArrivalDto']

const stateKey = (orderId: string) => [...workshopKeys.order(orderId), 'car-away'] as const
const url = (orderId: string) => `${WORKSHOP_API}/orders/${orderId}/car-away`

async function send<T>(path: string, init: RequestInit, fallback: string): Promise<T> {
  const response = await fetchWithAuth(path, { headers: { 'Content-Type': 'application/json' }, ...init })
  if (!response.ok) await throwApiResponseError(response, fallback)
  return (await response.json()) as T
}

export function useCarAwayState(orderId: string, enabled = true) {
  return useQuery<CarAwayState>({
    queryKey: stateKey(orderId),
    queryFn: () => send<CarAwayState>(url(orderId), { method: 'GET' }, 'Failed to load the visits'),
    enabled,
  })
}

/** Bay and mechanic change with every step, so the order, board, planner and lists are read again. */
function refresh(queryClient: QueryClient, orderId: string) {
  return Promise.all(
    [
      workshopKeys.order(orderId),
      workshopKeys.orders(),
      workshopKeys.orderCursorLists(),
      workshopKeys.planner(),
      [...workshopKeys.all, 'board'],
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  )
}

export function useTakeCarAway(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'car-away-take'],
    mutationFn: (payload: TakeCarAwayPayload) =>
      send<CarAwayState>(url(orderId), { method: 'POST', body: JSON.stringify(payload) }, 'Failed to record'),
    onSettled: () => refresh(queryClient, orderId),
  })
}

export function useCarArrival(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'car-away-arrival'],
    mutationFn: (payload: CarArrivalPayload) =>
      send<CarAwayState>(`${url(orderId)}/arrival`, { method: 'POST', body: JSON.stringify(payload) }, 'Failed to record'),
    onSettled: () => refresh(queryClient, orderId),
  })
}

export function useUndoCarAway(orderId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...workshopKeys.all, 'car-away-undo'],
    mutationFn: () => send<{ bayRestored: boolean }>(url(orderId), { method: 'DELETE' }, 'Failed to undo'),
    onSettled: () => refresh(queryClient, orderId),
  })
}
