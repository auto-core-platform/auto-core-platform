import { can, type Access, type PermissionId } from '@/access/access'
import type { DashboardWidget, DashboardWidgetTemplateKey } from '@/features/dashboard-widgets/types'

export type DashboardWidgetTemplate = Pick<
  DashboardWidget,
  'sourceKey' | 'href' | 'displayType' | 'groupByField' | 'metricCalculation' | 'templateKey'
> & {
  templateKey: DashboardWidgetTemplateKey
  /** The widget is only put in for members who may read its source. */
  permission: PermissionId
  /**
   * Marks the role the widget is for: a member who only reads the source (accounting reads workshop orders) does not
   * get it. Set for the workshop day widgets (who work orders), the finance widgets (who follow receivables) and open
   * supplier bills (who pay them).
   */
  rolePermission?: PermissionId
}

const OPEN_ORDER_STATUSES = 'SCHEDULED,INTAKE,IN_PROGRESS'
/** A finished or invoiced car can still be waiting for its owner; the pickup filter drops handed over cars. */
const NOT_CANCELLED_STATUSES = `${OPEN_ORDER_STATUSES},COMPLETED,INVOICED`

/** Role defaults in display order. A role gets exactly the templates whose read permission it holds. */
export const DASHBOARD_WIDGET_TEMPLATES: readonly DashboardWidgetTemplate[] = [
  {
    templateKey: 'workshopToday',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: `/workshop/orders?filter_statuses=${OPEN_ORDER_STATUSES}&filter_scheduled_from=today&filter_scheduled_before=tomorrow`,
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'workshopReady',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: '/workshop/orders?filter_statuses=COMPLETED',
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'workshopPickupToday',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: `/workshop/orders?filter_statuses=${NOT_CANCELLED_STATUSES}&filter_pickup_from=today&filter_pickup_before=tomorrow`,
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'workshopEstimatePending',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: `/workshop/orders?filter_statuses=${OPEN_ORDER_STATUSES}&filter_estimate_state=PENDING`,
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'workshopWaiting',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: '/workshop/orders?filter_status=waiting',
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'workshopOverdue',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: `/workshop/orders?filter_statuses=${OPEN_ORDER_STATUSES}&filter_scheduled_before=today`,
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'workshopByStatus',
    permission: 'workshop.capacity.read',
    sourceKey: 'workshop-orders',
    href: '/workshop/orders',
    displayType: 'donut',
    groupByField: 'status',
  },
  {
    templateKey: 'invoicesOverdue',
    permission: 'invoice.read',
    rolePermission: 'finance.receivables.read',
    sourceKey: 'invoices',
    href: '/sales/invoices?filter_status=OVERDUE',
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'invoicesOpen',
    permission: 'invoice.read',
    rolePermission: 'finance.receivables.read',
    sourceKey: 'invoices',
    href: '/sales/invoices?filter_status=OPEN',
    displayType: 'list',
  },
  {
    templateKey: 'purchaseBillsOpen',
    permission: 'purchase.invoice.read',
    // Paying supplier bills is accounting work: not for the service advisor's counter view.
    rolePermission: 'purchase.invoice.pay',
    sourceKey: 'purchase-bills',
    href: '/purchase-bills?filter_status=POSTED',
    displayType: 'list',
  },
  {
    templateKey: 'gewaehrleistungDue',
    permission: 'vehicle_stock.gewaehrleistung.read',
    sourceKey: 'gewaehrleistung-due',
    href: '/vehicles/gewaehrleistung-due?days=30',
    displayType: 'metric',
    metricCalculation: 'count',
  },
]

/** The widgets put in on a member's first visit: the templates their permissions allow. */
export function defaultWidgetsForAccess(access: Access): Omit<DashboardWidget, 'id' | 'createdAt'>[] {
  return DASHBOARD_WIDGET_TEMPLATES.filter(
    (template) => can(access, template.permission) && (!template.rolePermission || can(access, template.rolePermission)),
  ).map((template) => ({
    templateKey: template.templateKey,
    sourceKey: template.sourceKey,
    href: template.href,
    displayType: template.displayType,
    groupByField: template.groupByField,
    metricCalculation: template.metricCalculation,
    // The title is translated from `templateKey` when shown; the stored name is only a fallback.
    name: template.templateKey,
    sourceLabel: template.sourceKey,
  }))
}

/** Sources a member can add from the empty dashboard, each with the permission that reads it. */
export const DASHBOARD_SOURCE_CHOICES: readonly { sourceKey: string; href: string; permission: PermissionId }[] = [
  { sourceKey: 'workshop-orders', href: '/workshop/orders', permission: 'workshop.order.read' },
  { sourceKey: 'vehicles', href: '/vehicles', permission: 'vehicle.read' },
  { sourceKey: 'customers', href: '/customers', permission: 'customer.read' },
  { sourceKey: 'sales-orders', href: '/sales-orders', permission: 'sales.order.read' },
  { sourceKey: 'invoices', href: '/sales/invoices', permission: 'invoice.read' },
  { sourceKey: 'purchase-orders', href: '/purchase-orders', permission: 'purchase.order.read' },
  { sourceKey: 'purchase-bills', href: '/purchase-bills', permission: 'purchase.invoice.read' },
  { sourceKey: 'vendors', href: '/vendors', permission: 'vendor.read' },
  { sourceKey: 'inventory', href: '/inventory', permission: 'catalog.read' },
  { sourceKey: 'gewaehrleistung-due', href: '/vehicles/gewaehrleistung-due?days=30', permission: 'vehicle_stock.gewaehrleistung.read' },
]

/** Set once the role defaults were offered; a stored empty list alone cannot tell "never configured" from "removed all". */
export const defaultsMarkerKey = (storageKey: string) => `${storageKey}:defaults`

/** Set when the server refused to record the offer (read-only session): this browser then stops asking. */
export const defaultsRejectedKey = (storageKey: string) => `${storageKey}:defaults-rejected`
