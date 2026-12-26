import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { CostBearer, CostBearerPayer } from './types'
import { fetchWithAuth } from './client'
import { parseHttpError } from '@/lib/error-utils'

export type UpsertCostBearerPayerPayload = {
    cost_bearer: Extract<CostBearer, 'WARRANTY' | 'GOODWILL'>
    brand_id?: number | null
    /** AUT-4587: omitted or null = every company. */
    legal_entity_id?: string | null
    payer_customer_id: string
    labor_price_group_id?: string | null
    /** AUT-4354: prices the parts this payer is billed for; omitted keeps the stored group. */
    parts_price_group_id?: string | null
}

const costBearerPayerKeys = {
    all: ['finance', 'cost-bearer-payers'] as const,
    upsert: ['finance', 'cost-bearer-payers', 'upsert'] as const,
    remove: ['finance', 'cost-bearer-payers', 'delete'] as const,
}

export function useCostBearerPayers(enabled: boolean) {
    return useQuery<CostBearerPayer[]>({
        queryKey: costBearerPayerKeys.all,
        enabled,
        queryFn: async () => {
            const response = await fetchWithAuth('/api/finance/cost-bearer-payers')
            if (!response.ok) throw await parseHttpError(response, 'Failed to fetch payers')
            return response.json()
        },
    })
}

export function useUpsertCostBearerPayer() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: costBearerPayerKeys.upsert,
        mutationFn: async (payload: UpsertCostBearerPayerPayload) => {
            const response = await fetchWithAuth('/api/finance/cost-bearer-payers', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            })
            if (!response.ok) throw await parseHttpError(response, 'Failed to save payer')
            return response.json() as Promise<CostBearerPayer>
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: costBearerPayerKeys.all }),
    })
}

export function useDeleteCostBearerPayer() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: costBearerPayerKeys.remove,
        mutationFn: async (id: string) => {
            const response = await fetchWithAuth(`/api/finance/cost-bearer-payers/${id}`, { method: 'DELETE' })
            if (!response.ok) throw await parseHttpError(response, 'Failed to delete payer')
        },
        onSuccess: () => queryClient.invalidateQueries({ queryKey: costBearerPayerKeys.all }),
    })
}
