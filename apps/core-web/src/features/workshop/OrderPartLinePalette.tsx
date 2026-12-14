import type { WorkshopOrder } from '@/api/types'
import { useOrderPartLinePalette } from './use-order-part-line-palette'

/** Renders nothing; publishes the part-line actions of the order page to Cmd+K while mounted (AUT-2404). */
export function OrderPartLinePalette({ order, isLocked }: { order: Pick<WorkshopOrder, 'id' | 'tasks'>; isLocked: boolean }) {
  useOrderPartLinePalette(order, isLocked)
  return null
}
