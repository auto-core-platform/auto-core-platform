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
   * get it. Set for the workshop day widgets (who work orders) and the finance widgets (who follow receivables).
   */
  rolePermission?: PermissionId
}

const OPEN_ORDER_STATUSES = 'SCHEDULED,INTAKE,IN_PROGRESS'
const READY_HREF = '/workshop/orders?filter_status=pickup'
const TODAY_HREF = `/workshop/orders?filter_statuses=${OPEN_ORDER_STATUSES}&filter_workshop_day=today`

/** Role defaults in display order. A role gets exactly the templates whose read permission it holds. */
export const DASHBOARD_WIDGET_TEMPLATES: readonly DashboardWidgetTemplate[] = [
  {
    templateKey: 'workshopToday',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: TODAY_HREF,
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'workshopReady',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.order.update',
    sourceKey: 'workshop-orders',
    href: READY_HREF,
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

/**
 * Links of role defaults stored before they changed: `workshopReady` also counted cars already handed over
 * (AUT-2849), `workshopToday` missed walk-ins without appointment (AUT-2872). `names` holds the template key and the
 * DE/EN titles the edit dialog stored as the name. The API repairs the link on edit.
 */
const OUTDATED_TEMPLATE_LINKS: readonly { names: readonly string[]; href: string; currentHref: string }[] = [
  {
    names: ['workshopReady', 'Fertig zur Abholung', 'Ready for pickup'],
    href: '/workshop/orders?filter_statuses=COMPLETED',
    currentHref: READY_HREF,
  },
  {
    names: ['workshopToday', 'Heute geplant', 'Planned today'],
    href: `/workshop/orders?filter_statuses=${OPEN_ORDER_STATUSES}&filter_scheduled_from=today&filter_scheduled_before=tomorrow`,
    currentHref: TODAY_HREF,
  },
]

/**
 * Role defaults are stored with their link, so an old stored one is read with today's. The server keeps the template
 * key or title as `name`; a link the member saved under an own name stays as it is.
 */
export function withCurrentTemplateHref<T extends Pick<DashboardWidget, 'name' | 'href'>>(widget: T): T {
  const outdated = OUTDATED_TEMPLATE_LINKS.find((link) => link.href === widget.href && link.names.includes(widget.name))
  return outdated ? { ...widget, href: outdated.currentHref } : widget
}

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
