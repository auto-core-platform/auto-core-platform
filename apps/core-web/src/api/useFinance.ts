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
        mutationFn: async (data: Omit<RevenueGroup, 'id'>) => {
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

