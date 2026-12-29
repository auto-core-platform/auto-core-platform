import type { MechanicQueueResponse } from '@/api/mechanic'

/** The mechanic's own open work on one order, taken from the queue (no order read needed). */
export function findOwnOrderWork(response: MechanicQueueResponse, orderId: string) {
  const tasks = response.data.filter((item) => item.orderId === orderId)
  const planned = response.planned?.find((order) => order.orderId === orderId)
  const source = tasks[0] ?? planned
  return {
    tasks,
    planned,
    subject: source ? { orderNumber: source.orderNumber, vehicle: source.vehicle } : null,
  }
}
