import type { WorkshopOrder } from '@/api/types'
import type { MenuEntry } from '@/components/document/DocumentMoreMenu'
import { createSignRepairOrderAction } from '@/features/actions/repair-order-actions'
import { useOrderDocumentEntry } from '@/features/workshop/check-in/use-check-in-protocol'
import { useRepairOrderParam } from './repair-order-param'
import { canSignRepairOrder, useOrderRepairOrder } from './use-order-repair-order'

/** "Reparaturauftrag" in "⋯" of the order, with or without a check-in; never for internal orders. */
export function useRepairOrderMenuEntries(order: Pick<WorkshopOrder, 'id' | 'status'>): MenuEntry[] {
  const { data } = useOrderRepairOrder(order.id)
  const [, open] = useRepairOrderParam()
  return useOrderDocumentEntry(createSignRepairOrderAction, order.id, {
    offered: canSignRepairOrder(data, order.status),
    enabled: true,
    onRun: () => open('tablet'),
  })
}
