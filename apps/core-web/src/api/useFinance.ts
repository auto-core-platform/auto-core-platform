import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { FinanceSettings, RevenueGroup } from './types'
import { fetchWithAuth } from './client'
import { throwApiResponseError } from './api-error'
import { siteAdminKeys } from './site-admin'
import { postingLockKeys } from './usePostingLock'
import { accountingExportKeys } from './useAccountingExports'

export const financeKeys = {
    all: ['finance'] as const,
    settings: () => [...financeKeys.all, 'settings'] as const,
    /** Settings with the number series and lock date of one legal entity (AUT-1651). */
    entitySettings: (legalEntityId: string | undefined) => [...financeKeys.settings(), legalEntityId ?? 'default'] as const,
    /** AUT-2921: lock date and exports of the period that would reopen. */
    periodUnlock: (legalEntityId: string | undefined, newLockDate: string | null) =>
        [...financeKeys.all, 'period-unlock', legalEntityId ?? 'default', newLockDate] as const,
    revenueGroups: () => [...financeKeys.all, 'revenue-groups'] as const,
    revenueGroupTaxRates: () => [...financeKeys.revenueGroups(), 'tax-rates'] as const,
}

function financeSettingsUrl(legalEntityId: string | undefined) {
    return legalEntityId ? `/api/finance/settings?legal_entity_id=${encodeURIComponent(legalEntityId)}` : '/api/finance/settings'
}

/** Without a legal entity the server answers for the one of the active site. */
export function useFinanceSettings(legalEntityId?: string, options: { enabled?: boolean } = {}) {
    return useQuery<FinanceSettings>({
        queryKey: financeKeys.entitySettings(legalEntityId),
        enabled: options.enabled ?? true,
        // Switching the legal entity keeps the picker (and its options) on screen while the next entity loads.
        placeholderData: legalEntityId ? keepPreviousData : undefined,
        queryFn: async () => {
            const response = await fetchWithAuth(financeSettingsUrl(legalEntityId))
            if (!response.ok) throw new Error('Failed to fetch finance settings')
            return response.json()
        },
    })
}

export function useUpdateFinanceSettings(legalEntityId?: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (
            data: Omit<
                Partial<FinanceSettings>,
                'estimate_overrun_threshold_pct' | 'write_off_small_amount_limit' | 'write_off_skonto_percent_limit'
            > & {
                estimate_overrun_threshold_pct?: number | string
                write_off_small_amount_limit?: number | string
                write_off_skonto_percent_limit?: number | string
            },
        ) => {
            const response = await fetchWithAuth(financeSettingsUrl(legalEntityId), {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) await throwApiResponseError(response, 'Failed to update finance settings')
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: financeKeys.settings() })
            queryClient.invalidateQueries({ queryKey: postingLockKeys.all })
        },
    })
}

/** Forward-only lock date of one legal entity (AUT-2891), allowed to ACCOUNTING unlike the other finance settings. */
export function useAdvanceLockDate(legalEntityId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: ['finance', 'lock-date', 'advance'],
        mutationFn: async (lockDate: string) => {
            const response = await fetchWithAuth(
                `/api/finance/settings/lock-date?legal_entity_id=${encodeURIComponent(legalEntityId)}`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ lock_date: lockDate }),
                },
            )
            if (!response.ok) await throwApiResponseError(response, 'Failed to move the lock date')
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: financeKeys.settings() })
            queryClient.invalidateQueries({ queryKey: accountingExportKeys.all })
            queryClient.invalidateQueries({ queryKey: postingLockKeys.all })
        },
    })
}

/** Begins the closing of a month, or opens it again for everyone with `closingDate: null` and a reason (AUT-4901). */
export function useSetClosingDate(legalEntityId: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: ['finance', 'closing-date', 'set'],
        mutationFn: async ({ closingDate, reason }: { closingDate: string | null; reason?: string }) => {
            const response = await fetchWithAuth(
                `/api/finance/settings/closing-date?legal_entity_id=${encodeURIComponent(legalEntityId)}`,
                {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ closing_date: closingDate, reason }),
                },
            )
            if (!response.ok) await throwApiResponseError(response, 'Failed to move the closing date')
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: financeKeys.settings() })
            queryClient.invalidateQueries({ queryKey: accountingExportKeys.all })
            queryClient.invalidateQueries({ queryKey: postingLockKeys.all })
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

/** VAT rates a new revenue group may use for this tenant; undefined until loaded (fetched only while the dialog is open). */
export function useRevenueGroupTaxRates(options: { enabled?: boolean } = {}) {
    return useQuery<number[]>({
        enabled: options.enabled ?? true,
        queryKey: financeKeys.revenueGroupTaxRates(),
        queryFn: async () => {
            const response = await fetchWithAuth('/api/finance/revenue-groups/tax-rates')
            if (!response.ok) throw new Error('Failed to fetch revenue group tax rates')
            return ((await response.json()) as { allowed_tax_rates: number[] }).allowed_tax_rates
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
    is_default?: true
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
