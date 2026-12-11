import type { WorkshopOrder } from '@/api/types'
import type { WorkshopWaitingState } from '@/features/actions/work-order-row-actions'

const LIVE_STATUSES = new Set(['SCHEDULED', 'INTAKE', 'IN_PROGRESS'])

/** The blocking task states of a live order (parts first), once each. Finished orders never show them. */
export function workshopWaitingStates(order: Pick<WorkshopOrder, 'status' | 'tasks'>): WorkshopWaitingState[] {
  if (!LIVE_STATUSES.has(order.status)) return []
  const tasks = order.tasks ?? []
  return (['WAITING_PARTS', 'WAITING_CUSTOMER'] as const).filter((state) => tasks.some((task) => task.status === state))
}
