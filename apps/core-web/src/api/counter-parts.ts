import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { parseHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import { purchaseOrderKeys } from './purchase-orders'
import type { components } from './generated/openapi'

export type CounterDemandLine = components['schemas']['CounterDemandLineDto']
export type CounterOrderStatus = components['schemas']['CounterOrderStatusDto']
export type CounterPickup = components['schemas']['CounterPickupDto']
export type CounterCancellation = components['schemas']['CounterCancellationDto']
export type CounterDecision = components['schemas']['DecideCounterCancellationDto']['decision']

const COUNTER_API = '/api/counter-parts'

export const counterPartKeys = {
  all: ['counter-parts'] as const,
  demand: ['counter-parts', 'demand'] as const,
  pickups: ['counter-parts', 'pickups'] as const,
  status: (orderId: string) => ['counter-parts', 'orders', orderId] as const,
}

async function ensureOk(response: Response, fallbackKey: 'loadFailed' | 'saveFailed') {
  if (!response.ok) throw await parseHttpError(response, i18n.t(`sales:counterParts.${fallbackKey}`))
  return response
}

function postInit(body?: unknown): RequestInit {
  return {
    method: 'POST',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  }
}

async function readJson<T>(response: Response): Promise<T> {
  return (await ensureOk(response, 'loadFailed')).json() as Promise<T>
}

/** Confirmed sales order lines without enough stock. */
export function useCounterDemand(enabled = true, refetchInterval?: number) {
  return useQuery<CounterDemandLine[]>({
    queryKey: counterPartKeys.demand,
    enabled,
    refetchInterval,
    queryFn: async () => readJson(await fetchWithAuth(`${COUNTER_API}/demand`)),
  })
}

export function useCounterPickups(enabled = true) {
  return useQuery<CounterPickup[]>({
    queryKey: counterPartKeys.pickups,
    enabled,
    queryFn: async () => readJson(await fetchWithAuth(`${COUNTER_API}/pickups`)),
  })
}

export function useCounterStatus(orderId: string, enabled = true) {
  return useQuery<CounterOrderStatus>({
    queryKey: counterPartKeys.status(orderId),
    enabled,
    // Receipt, picking and invoice happen on other screens.
    refetchOnMount: 'always',
    queryFn: async () => readJson(await fetchWithAuth(`${COUNTER_API}/orders/${orderId}`)),
  })
}

/** Ordering, the pickup e-mail and the cancel answer change what both sales and purchasing screens show. */
function useRefreshAfterCounterWrite() {
  const queryClient = useQueryClient()
  return () => {
    void queryClient.invalidateQueries({ queryKey: counterPartKeys.all })
    void queryClient.invalidateQueries({ queryKey: purchaseOrderKeys.all })
  }
}

export function useCreateCounterOrder() {
  const refresh = useRefreshAfterCounterWrite()
  return useMutation({
    mutationKey: [...counterPartKeys.all, 'order'],
    mutationFn: async (input: components['schemas']['CreateCounterSupplierOrderDto']) => {
      const response = await ensureOk(await fetchWithAuth(`${COUNTER_API}/supplier-orders`, postInit(input)), 'saveFailed')
      return (await response.json()) as components['schemas']['CounterSupplierOrderResultDto']
    },
    onSettled: refresh,
  })
}

export function useSendPickupEmail() {
  const refresh = useRefreshAfterCounterWrite()
  return useMutation({
    mutationKey: [...counterPartKeys.all, 'pickup-email'],
    mutationFn: async (orderId: string) => {
      await ensureOk(await fetchWithAuth(`${COUNTER_API}/orders/${orderId}/pickup-email`, postInit()), 'saveFailed')
    },
    onSettled: refresh,
  })
}

export function useDecideCancellation() {
  const refresh = useRefreshAfterCounterWrite()
  return useMutation({
    mutationKey: [...counterPartKeys.all, 'cancellation'],
    mutationFn: async ({ id, decision }: { id: string; decision: CounterDecision }) => {
      await ensureOk(await fetchWithAuth(`${COUNTER_API}/cancellations/${id}`, postInit({ decision })), 'saveFailed')
    },
    onSettled: refresh,
  })
}
