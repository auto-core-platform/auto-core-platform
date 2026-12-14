import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { z } from 'zod'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import type { Brand } from './types'
import { fetchWithAuth } from './client'

const BrandSchema = z.object({
    id: z.number(),
    name: z.string(),
    isVehicleMake: z.boolean(),
    isPartManufacturer: z.boolean(),
    isActive: z.boolean().default(true),
    logoUrl: z.string().optional().nullable(),
    createdAt: z.string().optional().nullable(),
    updatedAt: z.string().optional().nullable(),
})

const PaginatedBrandsSchema = z.object({
    data: z.array(BrandSchema),
    meta: z.object({
        total: z.number(),
        page: z.number(),
        limit: z.number(),
        totalPages: z.number(),
    }),
})

type BrandFilters = { isVehicleMake?: boolean; isPartManufacturer?: boolean; includeInactive?: boolean }

export const brandKeys = {
    all: ['brands'] as const,
    list: (filters?: BrandFilters) => [...brandKeys.all, 'list', filters] as const,
    detail: (id: number) => [...brandKeys.all, 'detail', id] as const,
}

export function useBrands(
    filters?: BrandFilters,
    options?: { enabled?: boolean },
) {
    return useQuery<Brand[]>({
        queryKey: brandKeys.list(filters),
        enabled: options?.enabled ?? true,
        queryFn: async () => {
            const params = new URLSearchParams()
            if (filters?.isVehicleMake !== undefined) params.append('isVehicleMake', filters.isVehicleMake.toString())
            if (filters?.isPartManufacturer !== undefined) params.append('isPartManufacturer', filters.isPartManufacturer.toString())
            if (filters?.includeInactive) params.append('includeInactive', 'true')

            const response = await fetchWithAuth(`/api/brands?${params.toString()}`)
            if (!response.ok) await throwHttpError(response, i18n.t('common:apiErrors.brands.loadFailed'))

            const raw = await response.json()
            const result = PaginatedBrandsSchema.safeParse(raw)

            if (!result.success) {
                console.error('API structure mismatch for brands:', result.error)
                return []
            }

            return result.data.data as unknown as Brand[]
        },
    })
}

async function saveBrand(url: string, method: 'POST' | 'PATCH', data: unknown) {
    const response = await fetchWithAuth(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
    })
    if (!response.ok) await throwHttpError(response, i18n.t('settings:brands.toast.saveFailed'))
    return response.json()
}

export function useCreateBrand() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: (data: Omit<Brand, 'id' | 'createdAt' | 'updatedAt' | 'isActive'>) => saveBrand('/api/brands', 'POST', data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: brandKeys.all })
        },
    })
}

export function useUpdateBrand() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: ({ id, ...data }: Partial<Brand> & { id: number }) => saveBrand(`/api/brands/${id}`, 'PATCH', data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: brandKeys.all })
        },
    })
}

export function useDeleteBrand() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: async (id: number) => {
            const response = await fetchWithAuth(`/api/brands/${id}`, {
                method: 'DELETE',
            })
            if (!response.ok) {
                await throwHttpError(response, i18n.t('common:apiErrors.brands.deleteFailed'))
            }
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: brandKeys.all })
        },
    })
}

export function useMergeBrand() {
    const queryClient = useQueryClient()
    return useMutation({
        mutationKey: ['brand', 'merge'],
        mutationFn: async ({ id, targetBrandId }: { id: number; targetBrandId: number }) => {
            const response = await fetchWithAuth(`/api/brands/${id}/merge`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ targetBrandId }),
            })
            if (!response.ok) await throwHttpError(response, i18n.t('settings:brands.toast.mergeFailed'))
            return response.json()
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: brandKeys.all })
        },
    })
}
