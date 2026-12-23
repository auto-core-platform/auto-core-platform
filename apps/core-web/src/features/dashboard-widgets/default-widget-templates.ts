import { can, type Access, type PermissionId } from '@/access/access'
import type { components } from '@/api/generated/openapi'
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
  /** Set for templates of one employee function; such a member gets these instead of the general ones. */
  employeeRole?: EmployeeRole
}

export type EmployeeRole = components['schemas']['EmployeeResponseDto']['role']

const OPEN_ORDER_STATUSES = 'SCHEDULED,INTAKE,IN_PROGRESS'
const READY_HREF = '/workshop/orders?filter_status=pickup'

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
  {
    templateKey: 'partsShortages',
    employeeRole: 'PARTS_CLERK',
    permission: 'parts.requisition.purchase',
    sourceKey: 'parts-shortages',
    href: '/purchase-orders/shortages',
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'purchaseOrdersOverdue',
    employeeRole: 'PARTS_CLERK',
    permission: 'purchase.order.read',
    sourceKey: 'purchase-orders',
    href: '/purchase-orders?filter_status=OVERDUE',
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'pickingToday',
    employeeRole: 'PARTS_CLERK',
    permission: 'workshop.order.read',
    rolePermission: 'workshop.parts.pick',
    sourceKey: 'workshop-pick-list',
    href: '/workshop/pick-list',
    displayType: 'metric',
    metricCalculation: 'count',
  },
  {
    templateKey: 'stockTransfersOpen',
    employeeRole: 'PARTS_CLERK',
    permission: 'stock.transfer.read',
    sourceKey: 'stock-transfers',
    href: '/stock-transfers?filter_todo=1',
    displayType: 'metric',
    metricCalculation: 'count',
  },
]

/** The link of `workshopReady` widgets stored before AUT-2849: it also counted cars already handed over. */
const LEGACY_READY_HREF = '/workshop/orders?filter_statuses=COMPLETED'
/** The template key, and the DE/EN titles the edit dialog stored as the name. The API repairs the link on edit. */
const LEGACY_READY_NAMES: readonly string[] = ['workshopReady', 'Fertig zur Abholung', 'Ready for pickup']

/**
 * Role defaults are stored with their link, so an old stored one is read with today's. The server keeps the template
 * key or title as `name`; a link the member saved under an own name stays as it is.
 */
export function withCurrentTemplateHref<T extends Pick<DashboardWidget, 'name' | 'href'>>(widget: T): T {
  if (!LEGACY_READY_NAMES.includes(widget.name) || widget.href !== LEGACY_READY_HREF) return widget
  return { ...widget, href: READY_HREF }
}

/** The allowed templates of the member's function, else the general ones. */
function templatesFor(access: Access, employeeRole: EmployeeRole | undefined): DashboardWidgetTemplate[] {
  const allowed = DASHBOARD_WIDGET_TEMPLATES.filter(
    (template) => can(access, template.permission) && (!template.rolePermission || can(access, template.rolePermission)),
  )
  const own = allowed.filter((template) => template.employeeRole !== undefined && template.employeeRole === employeeRole)
  return own.length > 0 ? own : allowed.filter((template) => template.employeeRole === undefined)
}

/** The widgets put in on a member's first visit: the templates their function and permissions allow. */
export function defaultWidgetsForAccess(access: Access, employeeRole?: EmployeeRole): Omit<DashboardWidget, 'id' | 'createdAt'>[] {
  return templatesFor(access, employeeRole).map((template) => ({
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
