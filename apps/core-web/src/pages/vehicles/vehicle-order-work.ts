import type { VehicleWorkshopOrderSummary } from './vehicle-detail-model'

function orderTasks(order: VehicleWorkshopOrderSummary) {
  return order.tasks ?? []
}

/** The work of an order in one line, from its task titles. */
export function getOrderWork(order: VehicleWorkshopOrderSummary): string {
  return orderTasks(order)
    .map((task) => task.title?.trim())
    .filter(Boolean)
    .join(', ')
}

function getPositionTexts(order: VehicleWorkshopOrderSummary): string[] {
  return orderTasks(order)
    .flatMap((task) => task.line_items ?? task.lineItems ?? [])
    .map((line) => line.description?.trim() ?? '')
    .filter(Boolean)
}

/** Lower case without the German ending, so "Bremse" also finds "Bremsbeläge". */
function searchStem(query: string) {
  const term = query.trim().toLowerCase()
  const stem = term.replace(/(en|e|n)$/, '')
  return stem.length >= 4 ? stem : term
}

export type OrderMatch = {
  order: VehicleWorkshopOrderSummary
  /** Positions that explain a hit which the visible work and concern do not show. */
  positions: string[]
}

export function searchOrders(orders: VehicleWorkshopOrderSummary[], query: string): OrderMatch[] {
  const stem = searchStem(query)
  if (!stem) return orders.map((order) => ({ order, positions: [] }))
  const hits = (text: string) => text.toLowerCase().includes(stem)

  return orders.flatMap((order) => {
    const visible = [order.order_number ?? '', getOrderWork(order), order.reported_issue ?? ''].some(hits)
    const positions = visible ? [] : [...new Set(getPositionTexts(order).filter(hits))]
    return visible || positions.length > 0 ? [{ order, positions }] : []
  })
}
