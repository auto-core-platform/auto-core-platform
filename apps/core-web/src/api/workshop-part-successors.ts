import { useQuery } from '@tanstack/react-query'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchWithAuth } from './client'
import type { components } from './generated/openapi'
import { workshopKeys } from './workshop/keys'
import { WORKSHOP_API } from './workshop/request'

export type PartSuccessor = components['schemas']['CatalogPartSearchItemDto']
type Response = components['schemas']['WorkshopPartSuccessorsResponseDto']

export const partSuccessorsKey = (orderId: string) => [...workshopKeys.all, 'part-successors', orderId] as const

const NONE = new Map<string, PartSuccessor>()

/** AUT-4058: the current part of the chain per superseded article on the order, keyed by the old article. */
export function usePartSuccessors(orderId: string | null | undefined, enabled = true): ReadonlyMap<string, PartSuccessor> {
  const access = useAccess()
  const { data } = useQuery({
    queryKey: partSuccessorsKey(orderId ?? ''),
    queryFn: async () => {
      const response = await fetchWithAuth(`${WORKSHOP_API}/orders/${encodeURIComponent(orderId!)}/part-successors`)
      if (!response.ok) throw new Error('Failed to fetch part successors')
      return (await response.json()) as Response
    },
    select: (body) => new Map((body.data ?? []).map((entry) => [entry.catalogItemId, entry.successor])),
    enabled: enabled && !!orderId && can(access, 'workshop.parts.pick'),
  })
  return data ?? NONE
}
