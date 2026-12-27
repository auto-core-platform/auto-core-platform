import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { throwHttpError } from '@/lib/error-utils'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'

type PartCost = components['schemas']['PurchasePartCostDto']

const FLOWS = {
  order: { path: '/api/purchase-order-part-costs', permission: 'purchase.order.update' },
  invoice: { path: '/api/purchase-invoice-part-costs', permission: 'purchase.invoice.create' },
} as const

export const purchasePartCostKeys = {
  all: ['purchase-part-costs'] as const,
  list: (flow: keyof typeof FLOWS, ids: string) => [...purchasePartCostKeys.all, flow, ids] as const,
}

const NO_COSTS: PartCost[] = []

/**
 * Puts the purchase prices on the part hits of order and bill entry. The stock API leaves them out without
 * `stock.cost.read` (AUT-3137), but whoever orders or records a part needs them. Only hits without the `cost_price`
 * key are looked up. While their prices load no hit is returned, so none can be picked unpriced.
 */
export function usePartsWithCosts<T extends { id: string }>(flow: keyof typeof FLOWS, parts: T[]) {
  const { path, permission } = FLOWS[flow]
  const allowed = can(useAccess(), permission)
  const ids = parts
    .filter((part) => !('cost_price' in part))
    .map((part) => part.id)
    .join(',')
  const query = useQuery({
    queryKey: purchasePartCostKeys.list(flow, ids),
    queryFn: async (): Promise<PartCost[]> => {
      const response = await fetchWithAuth(`${path}?itemIds=${ids}`)
      if (!response.ok) await throwHttpError(response)
      return response.json()
    },
    enabled: allowed && ids.length > 0,
    // A failed lookup must not hold back the entry: the hits then show without a price.
    retry: false,
  })
  const costs = query.data ?? NO_COSTS
  const priced = useMemo(() => {
    const byId = new Map(costs.map(({ catalogItemId, ...cost }) => [catalogItemId, cost]))
    return parts.map((part) => ({ ...part, ...byId.get(part.id) }))
  }, [parts, costs])
  return { parts: query.isLoading ? [] : priced, isLoading: query.isLoading }
}
