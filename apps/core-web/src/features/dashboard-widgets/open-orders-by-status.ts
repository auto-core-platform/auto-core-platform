import type { DashboardWidget } from '@/features/dashboard-widgets/types'

/** The open order statuses in the order an order passes through them: invoiced and cancelled orders are done. */
export const OPEN_ORDER_WORKFLOW_STATUSES = ['SCHEDULED', 'INTAKE', 'IN_PROGRESS', 'COMPLETED'] as const

export const OPEN_ORDERS_BY_STATUS_HREF = `/workshop/orders?filter_statuses=${OPEN_ORDER_WORKFLOW_STATUSES.join(',')}`

/** A role default stored before AUT-2863 links the bare list and so counted every order ever invoiced. */
export function withOpenOrdersHref(widget: DashboardWidget): DashboardWidget {
  const isStoredTemplate = (widget.templateKey ?? widget.name) === 'workshopByStatus' && widget.href === '/workshop/orders'
  return isStoredTemplate ? { ...widget, href: OPEN_ORDERS_BY_STATUS_HREF } : widget
}

/** Identified by what the server stores (it keeps no template key), so renaming the widget does not change it. */
export function isOpenOrdersByStatusWidget(widget: DashboardWidget): boolean {
  return widget.sourceKey === 'workshop-orders' && widget.groupByField === 'status' && widget.href === OPEN_ORDERS_BY_STATUS_HREF
}

/** The list of one status, with the list's own removable status filter instead of the widget's open-orders filter. */
export function orderStatusListHref(href: string, status: string): string {
  const url = new URL(href, 'http://localhost')
  url.searchParams.delete('filter_statuses')
  url.searchParams.set('filter_status', status)
  return `${url.pathname}${url.search}`
}
