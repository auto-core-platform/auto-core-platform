import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useRepairOrder, type RepairOrderState } from '@/api/workshop-repair-order'

/** The repair order of one order; members without the check-in read send no request. */
export function useOrderRepairOrder(orderId: string) {
  const access = useAccess()
  return useRepairOrder(orderId, can(access, 'workshop.check_in.read'))
}

/** Tasks that no signed repair order contains. */
export function useUnsignedTaskIds(orderId: string): ReadonlySet<string> {
  return new Set(useOrderRepairOrder(orderId).data?.unsignedTaskIds)
}

/** True when a new signature can be taken: not internal, not cancelled, and the customer data is readable. */
export function canSignRepairOrder(state: RepairOrderState | undefined, orderStatus: string): boolean {
  return Boolean(state && !state.isInternal && state.draft && orderStatus !== 'CANCELLED')
}
