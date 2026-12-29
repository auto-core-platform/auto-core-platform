import { useMutation, useQuery, queryOptions, useQueryClient } from '@tanstack/react-query'
import { fetchJsonWithAuth } from './api-error'

export type StandardFeeChargeBasis = 'PER_ORDER' | 'PER_PIECE' | 'PER_UNIT'
export type StandardFeeTriggerKind = 'LABOR_OPERATION' | 'LABOR_CATEGORY' | 'PART' | 'PART_REVENUE_GROUP'

export type StandardFeeTrigger = { kind: StandardFeeTriggerKind; refId: string; label: string }
export type StandardFeeSiteSetting = { siteId: string; netPrice: number | null; disabled: boolean }

export type StandardFee = {
  id: string
  legalEntityId: string
  name: string
  netPrice: number
  taxRate: number
  revenueGroupId: number | null
  chargeBasis: StandardFeeChargeBasis
  triggers: StandardFeeTrigger[]
  siteSettings: StandardFeeSiteSetting[]
  isActive: boolean
}

export type SaveStandardFeePayload = Omit<StandardFee, 'id' | 'triggers'> & {
  id?: string
  triggers: Array<Pick<StandardFeeTrigger, 'kind' | 'refId'>>
}

export type AvailableStandardFee = { id: string; name: string; netPrice: number; taxRate: number }

export const standardFeeKeys = {
  all: ['standard-fees'] as const,
  list: (legalEntityId: string) => [...standardFeeKeys.all, 'list', legalEntityId] as const,
  available: () => [...standardFeeKeys.all, 'available'] as const,
}

export function useStandardFees(legalEntityId: string) {
  return useQuery<StandardFee[]>({
    queryKey: standardFeeKeys.list(legalEntityId),
    queryFn: () =>
      fetchJsonWithAuth(
        `/api/standard-fees?legalEntityId=${encodeURIComponent(legalEntityId)}`,
        'Failed to load standard fees',
      ),
  })
}

/** Fees of the active site, offered in the line search of an order. */
export const availableStandardFeesQueryOptions = queryOptions<AvailableStandardFee[]>({
  queryKey: standardFeeKeys.available(),
  queryFn: () => fetchJsonWithAuth('/api/standard-fees/available', 'Failed to load standard fees'),
})

export const useAvailableStandardFees = (enabled = true) => useQuery({ ...availableStandardFeesQueryOptions, enabled })

function sendStandardFee(url: string, method: 'POST' | 'PATCH', body: Omit<SaveStandardFeePayload, 'id'>) {
  return fetchJsonWithAuth<StandardFee>(url, 'Failed to save standard fee', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

export function useSaveStandardFee() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: [...standardFeeKeys.all, 'save'],
    mutationFn: ({ id, ...body }: SaveStandardFeePayload) =>
      id ? sendStandardFee(`/api/standard-fees/${id}`, 'PATCH', body) : sendStandardFee('/api/standard-fees', 'POST', body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: standardFeeKeys.all }),
  })
}
