import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FinanceSettings, RevenueGroup } from './types'
import { fetchWithAuth } from './client'
import { throwApiResponseError } from './api-error'
import { siteAdminKeys } from './site-admin'

export const financeKeys = {
    all: ['finance'] as const,
    settings: () => [...financeKeys.all, 'settings'] as const,
    revenueGroups: () => [...financeKeys.all, 'revenue-groups'] as const,
}

export function useFinanceSettings() {
    return useQuery<FinanceSettings>({
        queryKey: financeKeys.settings(),
        queryFn: async () => {
            const response = await fetchWithAuth('/api/finance/settings')
            if (!response.ok) throw new Error('Failed to fetch finance settings')
            return response.json()
        },
    })
}

export function useUpdateFinanceSettings() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (data: Partial<FinanceSettings>) => {
            const response = await fetchWithAuth('/api/finance/settings', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) await throwApiResponseError(response, 'Failed to update finance settings')
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: financeKeys.settings() })
        },
    })
}

export function useRevenueGroups(options: { enabled?: boolean } = {}) {
    return useQuery<RevenueGroup[]>({
        queryKey: financeKeys.revenueGroups(),
        enabled: options.enabled ?? true,
        queryFn: async () => {
            const response = await fetchWithAuth('/api/finance/revenue-groups')
            if (!response.ok) throw new Error('Failed to fetch revenue groups')
            return response.json()
        },
    })
}

export function useCreateRevenueGroup() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (data: Pick<RevenueGroup, 'name' | 'tax_rate' | 'account_number' | 'is_default'>) => {
            const response = await fetchWithAuth('/api/finance/revenue-groups', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) await throwApiResponseError(response, 'Failed to create revenue group')
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: financeKeys.revenueGroups() })
            // A new group becomes a required category of every accounting profile.
            queryClient.invalidateQueries({ queryKey: siteAdminKeys.accountingProfiles() })
        },
    })
}

export type UpdateRevenueGroupPayload = {
    id: number
    name?: string
    account_number?: string
    is_active?: boolean
}

export function useUpdateRevenueGroup() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: ['finance', 'revenue-group', 'update'],
        mutationFn: async ({ id, ...data }: UpdateRevenueGroupPayload): Promise<RevenueGroup> => {
            const response = await fetchWithAuth(`/api/finance/revenue-groups/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) await throwApiResponseError(response, 'Failed to update revenue group')
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: financeKeys.revenueGroups() })
        },
    })
}
