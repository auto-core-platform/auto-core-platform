import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

const LABOR_API = '/api/labor'

export const laborKeys = {
  all: ['labor'] as const,
  categories: () => [...laborKeys.all, 'categories'] as const,
  priceGroups: () => [...laborKeys.all, 'price-groups'] as const,
  /** Below `priceGroups`, so saving a group also refreshes the customer's rate. */
  customerRate: (customerId: string | null | undefined, date: string) =>
    [...laborKeys.priceGroups(), 'customer', customerId, date] as const,
  priceGroupImpact: (id: string, rate: number, validFrom: string) =>
    [...laborKeys.priceGroups(), id, 'rate-impact', rate, validFrom] as const,
  operations: () => [...laborKeys.all, 'operations'] as const,
  operationsList: (queryParams?: object) => [...laborKeys.operations(), queryParams] as const,
  operation: (id: string) => [...laborKeys.all, 'operation', id] as const,
  search: (query: string, workshopOrderId: string) =>
    [...laborKeys.all, 'search', query, workshopOrderId] as const,
}

// ── Types ─────────────────────────────────────────────────────────────────────

export type LaborCategoriesResponse = components['schemas']['LaborCategoriesResponseDto']

export type CreateLaborCategoryPayload = components['schemas']['CreateLaborCategoryDto']
export type UpdateLaborCategoryPayload = components['schemas']['UpdateLaborCategoryDto']

export type LaborPriceGroup = components['schemas']['LaborPriceGroupResponseDto']
export type LaborPriceGroupRateImpact = components['schemas']['LaborPriceGroupRateImpactResponseDto']
export type CreateLaborPriceGroupPayload = components['schemas']['CreateLaborPriceGroupDto']
export type UpdateLaborPriceGroupPayload = components['schemas']['UpdateLaborPriceGroupDto']

export type LaborOperation = components['schemas']['LaborOperationResponseDto']
export type PaginatedLaborOperations = components['schemas']['PaginatedLaborOperationsResponseDto']
export type CreateLaborOperationPayload = components['schemas']['CreateLaborOperationDto']
export type UpdateLaborOperationPayload = components['schemas']['UpdateLaborOperationDto']
export type BulkLaborRatePayload = components['schemas']['BulkLaborOperationRateDto']
export type BulkLaborRateResult = components['schemas']['BulkLaborOperationRateResponseDto']
export type ResolvedLaborOperation = components['schemas']['ResolvedLaborOperationResponseDto']

/**
 * Flattens hierarchical labor categories into a list for dropdowns.
 * Includes parent categories and their children with a separator.
 */
export function flattenLaborCategories(response?: LaborCategoriesResponse) {
  if (!response?.data) return []
  return response.data.flatMap((cat) => [
    { id: cat.id, name: cat.name },
    ...cat.children.map((child) => ({
      id: child.id,
      name: `${cat.name} › ${child.name}`,
    })),
  ])
}

// ── Categories ────────────────────────────────────────────────────────────────

export function useLaborCategories() {
  return useQuery<LaborCategoriesResponse>({
    queryKey: laborKeys.categories(),
    queryFn: async () => {
      const res = await fetchWithAuth(`${LABOR_API}/categories`)
      if (!res.ok) await throwHttpError(res, i18n.t('common:apiErrors.labor.loadCategoriesFailed'))
      return res.json()
    },
  })
}

export function useCreateLaborCategory() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (data: CreateLaborCategoryPayload) => {
      const res = await fetchWithAuth(`${LABOR_API}/categories`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) throw new Error('Failed to create labor category')
      return res.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: laborKeys.categories() })
    },
  })
}

export function useUpdateLaborCategory() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: UpdateLaborCategoryPayload }) => {
      const res = await fetchWithAuth(`${LABOR_API}/categories/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) throw new Error('Failed to update labor category')
      return res.json()
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: laborKeys.categories() })
    },
  })
}

export function useDeleteLaborCategory() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await fetchWithAuth(`${LABOR_API}/categories/${id}`, {
        method: 'DELETE',
      })
      if (!res.ok) {
        await throwHttpError(res, i18n.t('common:apiErrors.labor.deleteCategoryFailed'))
      }
      return id
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: laborKeys.categories() })
    },
  })
}

// ── Price groups ──────────────────────────────────────────────────────────────

export function useLaborPriceGroups(enabled = true) {
  return useQuery<LaborPriceGroup[]>({
    queryKey: laborKeys.priceGroups(),
    enabled,
    queryFn: async () => {
      const res = await fetchWithAuth(`${LABOR_API}/price-groups`)
      if (!res.ok) await throwHttpError(res, i18n.t('settings:labor.priceGroups.toast.loadFailed'))
      const body = (await res.json()) as { data: LaborPriceGroup[] }
      return body.data
    },
  })
}

/** Open labor lines of the group's customers that still carry another rate than the planned one. */
export function useLaborPriceGroupRateImpact(groupId: string, rate: number | null, validFrom: string, enabled: boolean) {
  return useQuery<LaborPriceGroupRateImpact>({
    queryKey: laborKeys.priceGroupImpact(groupId, rate ?? 0, validFrom),
    enabled: enabled && rate !== null,
    queryFn: async () => {
      const params = new URLSearchParams({ hourly_rate: String(rate), valid_from: validFrom })
      const res = await fetchWithAuth(`${LABOR_API}/price-groups/${groupId}/rate-impact?${params.toString()}`)
      if (!res.ok) await throwHttpError(res, i18n.t('settings:labor.priceGroups.rateChange.impactFailed'))
      return (await res.json()) as LaborPriceGroupRateImpact
    },
  })
}

async function sendPriceGroup(url: string, method: 'POST' | 'PATCH', data: unknown) {
  const res = await fetchWithAuth(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) await throwHttpError(res, i18n.t('settings:labor.priceGroups.toast.saveFailed'))
  return (await res.json()) as LaborPriceGroup
}

/** Creates a group, or updates it when `id` is given. */
export function useSaveLaborPriceGroup() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...laborKeys.all, 'price-group', 'save'],
    mutationFn: ({ id, data }: { id?: string; data: CreateLaborPriceGroupPayload | UpdateLaborPriceGroupPayload }) =>
      id ? sendPriceGroup(`${LABOR_API}/price-groups/${id}`, 'PATCH', data) : sendPriceGroup(`${LABOR_API}/price-groups`, 'POST', data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: laborKeys.priceGroups() })
    },
  })
}

// ── Operations ────────────────────────────────────────────────────────────────

export type LaborOperationsFilter = { search: string; categoryId: string; includeInactive: boolean; page: number }

export const LABOR_OPERATIONS_PAGE_SIZE = 25

export function useLaborOperations(filter: LaborOperationsFilter, enabled = true) {
  return useQuery<PaginatedLaborOperations>({
    queryKey: laborKeys.operationsList(filter),
    enabled,
    queryFn: async () => {
      const params = new URLSearchParams({ page: String(filter.page), limit: String(LABOR_OPERATIONS_PAGE_SIZE) })
      if (filter.search) params.set('search', filter.search)
      if (filter.categoryId) params.set('categoryId', filter.categoryId)
      if (!filter.includeInactive) params.set('isActive', 'true')
      const res = await fetchWithAuth(`${LABOR_API}/operations?${params.toString()}`)
      if (!res.ok) await throwHttpError(res, i18n.t('settings:labor.workValues.toast.loadFailed'))
      return res.json()
    },
  })
}

async function sendOperation(url: string, method: 'POST' | 'PATCH', data: unknown) {
  const res = await fetchWithAuth(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  })
  if (!res.ok) await throwHttpError(res, i18n.t('settings:labor.workValues.toast.saveFailed'))
  return (await res.json()) as LaborOperation
}

/** Creates an operation, or updates it when `id` is given. */
export function useSaveLaborOperation() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...laborKeys.all, 'operation', 'save'],
    mutationFn: ({ id, data }: { id?: string; data: CreateLaborOperationPayload | UpdateLaborOperationPayload }) =>
      id ? sendOperation(`${LABOR_API}/operations/${id}`, 'PATCH', data) : sendOperation(`${LABOR_API}/operations`, 'POST', data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: laborKeys.operations() })
    },
  })
}

/** Sets one rate on all active operations matching the filter; `dryRun` only counts them. */
export function useBulkLaborRate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...laborKeys.all, 'operation', 'bulk-rate'],
    mutationFn: async (data: BulkLaborRatePayload) => {
      const res = await fetchWithAuth(`${LABOR_API}/operations/bulk-rate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      if (!res.ok) await throwHttpError(res, i18n.t('settings:labor.workValues.toast.bulkFailed'))
      return (await res.json()) as BulkLaborRateResult
    },
    onSuccess: (_result, variables) => {
      if (!variables.dryRun) void queryClient.invalidateQueries({ queryKey: laborKeys.operations() })
    },
  })
}

export function useLaborOperation(id: string) {
  return useQuery<LaborOperation>({
    queryKey: laborKeys.operation(id),
    queryFn: async () => {
      const res = await fetchWithAuth(`${LABOR_API}/operations/${id}`)
      if (!res.ok) throw new Error('Failed to fetch labor operation')
      return res.json()
    },
    enabled: !!id,
  })
}

/** The rate of the customer's active price group on `date`; null when there is none. */
export async function fetchCustomerLaborRate(customerId: string, date: string): Promise<number | null> {
  const [customerRes, groupsRes] = await Promise.all([
    fetchWithAuth(`/api/customers/${customerId}`),
    fetchWithAuth(`${LABOR_API}/price-groups`),
  ])
  if (!customerRes.ok || !groupsRes.ok) throw new Error('Failed to fetch the customer labor rate')
  const { labor_price_group_id: groupId } = (await customerRes.json()) as { labor_price_group_id?: string | null }
  const { data } = (await groupsRes.json()) as { data: LaborPriceGroup[] }
  const group = data.find((candidate) => candidate.id === groupId && candidate.is_active)
  if (!group) return null
  // Rates come newest first; without one that has started, the group's own rate applies.
  return group.rates.find((rate) => rate.valid_from <= date)?.hourly_rate ?? group.hourly_rate
}

export function useCustomerLaborRate(customerId: string | null | undefined, date: string | null | undefined, enabled: boolean) {
  const day = date ?? new Date().toISOString().slice(0, 10)
  return useQuery<number | null>({
    queryKey: laborKeys.customerRate(customerId, day),
    queryFn: () => fetchCustomerLaborRate(customerId!, day),
    enabled: enabled && !!customerId,
    staleTime: 0,
  })
}

/**
 * Standard time and hourly rate that apply to this vehicle and customer on the service date (default today).
 * Returns null on any failure so the caller keeps the operation's own values.
 */
export async function fetchResolvedLaborOperation(
  id: string,
  vehicleId: string,
  customerId?: string | null,
  date?: string | null,
): Promise<ResolvedLaborOperation | null> {
  const params = new URLSearchParams({ vehicleId })
  if (customerId) params.set('customerId', customerId)
  if (date) params.set('date', date)
  try {
    const res = await fetchWithAuth(`${LABOR_API}/operations/${id}/resolved?${params.toString()}`)
    if (!res.ok) return null
    return await res.json()
  } catch {
    return null
  }
}
