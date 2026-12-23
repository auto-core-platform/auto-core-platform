import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'

export type LocationType = 'warehouse' | 'aisle' | 'shelf' | 'bin' | 'customer_storage' | 'staging_tote'

export interface StorageLocation {
    id: string
    name: string
    code: string
    type: LocationType
    parent_id?: string | null
    is_active?: boolean
    parent?: StorageLocation
    children?: StorageLocation[]
    _count?: {
        children: number
        stocks: number
        /** Positions with stock on hand > 0 (list endpoints); `stocks` also counts emptied rows. */
        countableStocks?: number
    }
}

export const locationKeys = {
    all: ['locations'] as const,
    tree: (includeInactive = false) => [...locationKeys.all, 'tree', { includeInactive }] as const,
    list: () => [...locationKeys.all, 'list'] as const,
    tyreRacks: () => [...locationKeys.list(), 'tyre-racks'] as const,
}

/** Pickers get active locations only; the settings page passes `includeInactive` to manage deactivated ones. */
export function useLocationTree(options?: { includeInactive?: boolean }) {
    const includeInactive = options?.includeInactive ?? false
    return useQuery<StorageLocation[]>({
        queryKey: locationKeys.tree(includeInactive),
        queryFn: async () => {
            const response = await fetchWithAuth(`/api/inventory/locations/tree${includeInactive ? '?includeInactive=true' : ''}`)
            if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.locations.loadFailed'))
            return response.json()
        },
    })
}

/** `tyreRacks`: only the customer tyre racks, readable without the inventory permission (technicians, AUT-4182). */
export function useLocations(options?: { enabled?: boolean; tyreRacks?: boolean }) {
    const path = options?.tyreRacks ? '/api/tyre-sets/racks' : '/api/inventory/locations'
    return useQuery<StorageLocation[]>({
        queryKey: options?.tyreRacks ? locationKeys.tyreRacks() : locationKeys.list(),
        queryFn: async () => {
            const response = await fetchWithAuth(path)
            if (!response.ok) throw new Error('Failed to fetch locations')
            return response.json()
        },
        enabled: options?.enabled ?? true,
    })
}

export function useCreateLocation() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (data: { name: string; code: string; type: LocationType; parentId?: string }) => {
            const response = await fetchWithAuth('/api/inventory/locations', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) {
                await throwHttpError(response, i18n.t('common:apiErrors.locations.createFailed'))
            }
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: locationKeys.all })
        },
    })
}

export function useUpdateLocation() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: ['location', 'update'],
        mutationFn: async ({ id, ...data }: { id: string; name?: string; code?: string; parentId?: string; isActive?: boolean }) => {
            const response = await fetchWithAuth(`/api/inventory/locations/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(data),
            })
            if (!response.ok) {
                await throwHttpError(response, i18n.t('common:apiErrors.locations.updateFailed'))
            }
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: locationKeys.all })
        },
    })
}

export function useDeleteLocation() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (id: string) => {
            const response = await fetchWithAuth(`/api/inventory/locations/${id}`, {
                method: 'DELETE',
            })
            if (!response.ok) {
                await throwHttpError(response, i18n.t('common:apiErrors.locations.deleteFailed'))
            }
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: locationKeys.all })
        },
    })
}
