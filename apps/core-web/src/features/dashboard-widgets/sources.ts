import { PURCHASE_INVOICE_STATUS_FILTERS } from '@/api/purchase-invoice-filters'
import type { DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'

/** Purchase order list status chips a segment can open exactly: the open chip also holds partially received orders. */
const PURCHASE_ORDER_SEGMENT_STATUSES: readonly string[] = ['DRAFT', 'COMPLETED', 'CANCELLED']

const isPurchaseOrderSegmentStatus = (value: string) => PURCHASE_ORDER_SEGMENT_STATUSES.includes(value)
const isPurchaseBillSegmentStatus = (value: string) => (PURCHASE_INVOICE_STATUS_FILTERS as readonly string[]).includes(value)

function rowId(row: unknown): string | null {
  const id = (row as { id?: unknown } | null)?.id
  return typeof id === 'string' || typeof id === 'number' ? encodeURIComponent(String(id)) : null
}

/** Builds a `detailHref` for a source whose records open at `${basePath}/:id${suffix}`. */
function detailRoute(basePath: string, suffix = ''): (row: unknown) => string | null {
  return (row) => {
    const id = rowId(row)
    return id === null ? null : `${basePath}/${id}${suffix}`
  }
}

const dashboardWidgetSourcesList: DashboardWidgetTableSource[] = [
  {
    sourceKey: 'workshop-orders',
    detailHref: detailRoute('/workshop/orders'),
    labelKey: 'dashboard.sources.workshop-orders',
    listPreviewFields: ['order_number', 'vehicle.plate', 'customer_name', 'scheduled_start_at', 'status'],
    previewFormats: { scheduled_start_at: 'dateTime' },
    fields: [
      { key: 'order_number', labelKey: 'dashboard.fields.orderNumber', type: 'categorical' },
      { key: 'customer.last_name', valueKey: 'customer_name', labelKey: 'dashboard.fields.customer', type: 'categorical' },
      { key: 'vehicle.make', labelKey: 'dashboard.fields.vehicleMake', type: 'categorical' },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status' },
    ],
  },
  {
    sourceKey: 'purchase-bills',
    detailHref: detailRoute('/purchase-bills'),
    labelKey: 'dashboard.sources.purchase-bills',
    listPreviewFields: ['vendor_invoice_number', 'vendor.name', 'status'],
    fields: [
      { key: 'vendor_invoice_number', labelKey: 'dashboard.fields.billNumber', type: 'categorical', listFilter: false },
      { key: 'vendor.name', labelKey: 'dashboard.fields.vendor', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status', listFilter: isPurchaseBillSegmentStatus },
      { key: 'total_amount', labelKey: 'dashboard.fields.totalAmount', type: 'currency' },
    ],
  },
  {
    sourceKey: 'invoices',
    detailHref: detailRoute('/sales/invoices'),
    labelKey: 'dashboard.sources.invoices',
    listPreviewFields: ['invoice_number', 'customer_name', 'outstanding_amount', 'due_date', 'status'],
    previewFormats: { outstanding_amount: 'openAmount', due_date: 'dueDate' },
    fields: [
      { key: 'invoice_number', labelKey: 'dashboard.fields.invoiceNumber', type: 'categorical', listFilter: false },
      { key: 'customer.last_name', valueKey: 'customer_name', labelKey: 'dashboard.fields.customerLastName', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status' },
      { key: 'outstanding_amount', labelKey: 'dashboard.fields.outstandingAmount', type: 'currency' },
      { key: 'total_gross', labelKey: 'dashboard.fields.totalAmount', type: 'currency' },
    ],
  },
  {
    sourceKey: 'parts-shortages',
    detailHref: (row) => {
      const orderId = (row as { workshopOrderId?: unknown } | null)?.workshopOrderId
      return typeof orderId === 'string' ? `/workshop/orders/${encodeURIComponent(orderId)}` : null
    },
    labelKey: 'dashboard.sources.parts-shortages',
    listPreviewFields: ['workshopOrderNumber', 'description', 'plate'],
    fields: [
      { key: 'workshopOrderNumber', labelKey: 'dashboard.fields.orderNumber', type: 'categorical', listFilter: false },
      { key: 'description', labelKey: 'dashboard.fields.description', type: 'categorical', listFilter: false },
      { key: 'plate', labelKey: 'dashboard.fields.plate', type: 'categorical', listFilter: false },
    ],
  },
  {
    sourceKey: 'workshop-pick-list',
    detailHref: detailRoute('/workshop/orders'),
    labelKey: 'dashboard.sources.workshop-pick-list',
    listPreviewFields: ['order_number', 'vehicle.plate', 'status'],
    fields: [
      { key: 'order_number', labelKey: 'dashboard.fields.orderNumber', type: 'categorical', listFilter: false },
      { key: 'vehicle.plate', labelKey: 'dashboard.fields.plate', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status', listFilter: false },
    ],
  },
  {
    sourceKey: 'stock-transfers',
    detailHref: detailRoute('/stock-transfers'),
    labelKey: 'dashboard.sources.stock-transfers',
    listPreviewFields: ['transferNumber', 'fromSiteName', 'status'],
    fields: [
      { key: 'transferNumber', labelKey: 'dashboard.fields.transferNumber', type: 'categorical', listFilter: false },
      { key: 'fromSiteName', labelKey: 'dashboard.fields.fromSite', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status', listFilter: false },
    ],
  },
  {
    sourceKey: 'purchase-orders',
    detailHref: detailRoute('/purchase-orders'),
    labelKey: 'dashboard.sources.purchase-orders',
    listPreviewFields: ['order_number', 'vendor.name', 'status'],
    fields: [
      { key: 'order_number', labelKey: 'dashboard.fields.orderNumberShort', type: 'categorical', listFilter: false },
      { key: 'vendor.name', labelKey: 'dashboard.fields.vendor', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status', listFilter: isPurchaseOrderSegmentStatus },
      { key: 'items.length', labelKey: 'dashboard.fields.items', type: 'number' },
    ],
  },
  {
    sourceKey: 'sales-orders',
    detailHref: detailRoute('/sales-orders'),
    labelKey: 'dashboard.sources.sales-orders',
    listPreviewFields: ['order_number', 'customer_name', 'status'],
    fields: [
      { key: 'order_number', labelKey: 'dashboard.fields.orderNumberShort', type: 'categorical', listFilter: false },
      { key: 'customer.last_name', valueKey: 'customer_name', labelKey: 'dashboard.fields.customerLastName', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status' },
      { key: 'total_amount', labelKey: 'dashboard.fields.totalAmount', type: 'currency' },
    ],
  },
  {
    sourceKey: 'inventory',
    detailHref: detailRoute('/inventory', '/ledger'),
    labelKey: 'dashboard.sources.inventory',
    listPreviewFields: ['sku', 'name', 'status'],
    fields: [
      { key: 'sku', labelKey: 'dashboard.fields.partNumber', type: 'categorical', listFilter: false },
      { key: 'name', labelKey: 'dashboard.fields.description', type: 'categorical', listFilter: false },
      { key: 'brand', labelKey: 'dashboard.fields.brand', type: 'categorical' },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status', listFilter: false },
      { key: 'price', labelKey: 'dashboard.fields.price', type: 'currency' },
    ],
  },
  {
    sourceKey: 'customers',
    detailHref: detailRoute('/customers'),
    labelKey: 'dashboard.sources.customers',
    listPreviewFields: ['customer_name', 'email', 'address_city'],
    fields: [
      { key: 'type', labelKey: 'dashboard.fields.type', type: 'categorical', enumFormat: 'customerType' },
      { key: 'last_name', labelKey: 'dashboard.fields.lastName', type: 'categorical', listFilter: false },
      { key: 'email', labelKey: 'dashboard.fields.email', type: 'categorical', listFilter: false },
      { key: 'address_city', labelKey: 'dashboard.fields.city', type: 'categorical', listFilter: false },
    ],
  },
  {
    sourceKey: 'vendors',
    detailHref: detailRoute('/vendors'),
    labelKey: 'dashboard.sources.vendors',
    listPreviewFields: ['name', 'email', 'account_number'],
    fields: [
      { key: 'name', labelKey: 'dashboard.fields.name', type: 'categorical' },
      { key: 'email', labelKey: 'dashboard.fields.email', type: 'categorical', listFilter: false },
      { key: 'account_number', labelKey: 'dashboard.fields.accountNumber', type: 'categorical', listFilter: false },
    ],
  },
  {
    sourceKey: 'vehicles',
    detailHref: detailRoute('/vehicles'),
    labelKey: 'dashboard.sources.vehicles',
    listPreviewFields: ['make', 'model', 'plate'],
    fields: [
      { key: 'make', labelKey: 'dashboard.fields.make', type: 'categorical' },
      { key: 'model', labelKey: 'dashboard.fields.model', type: 'categorical' },
      { key: 'plate', labelKey: 'dashboard.fields.plate', type: 'categorical' },
      { key: 'year', labelKey: 'dashboard.fields.year', type: 'number' },
    ],
  },
  {
    sourceKey: 'pickerl-due',
    detailHref: detailRoute('/vehicles'),
    labelKey: 'dashboard.sources.pickerl-due',
    listPreviewFields: ['plate', 'vehicle', 'customer', 'status', 'pickerl_due.due_month'],
    fields: [
      { key: 'plate', labelKey: 'dashboard.fields.plate', type: 'categorical', listFilter: false },
      { key: 'vehicle', labelKey: 'dashboard.fields.vehicle', type: 'categorical', listFilter: false },
      { key: 'customer', labelKey: 'dashboard.fields.customer', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'pickerlStatus' },
      { key: 'pickerl_due.due_month', labelKey: 'dashboard.fields.dueMonth', type: 'categorical', enumFormat: 'isoMonth', listFilter: false },
    ],
  },
  {
    sourceKey: 'gewaehrleistung-due',
    detailHref: (row) => {
      const vehicleId = (row as { vehicle_id?: unknown } | null)?.vehicle_id
      return typeof vehicleId === 'string' ? `/vehicles/${encodeURIComponent(vehicleId)}` : null
    },
    labelKey: 'dashboard.sources.gewaehrleistung-due',
    listPreviewFields: ['vehicle.plate', 'vehicle.label', 'customer_name', 'gewaehrleistung_ends_on'],
    fields: [
      { key: 'vehicle.plate', labelKey: 'dashboard.fields.plate', type: 'categorical', listFilter: false },
      { key: 'vehicle.label', labelKey: 'dashboard.fields.vehicle', type: 'categorical', listFilter: false },
      { key: 'customer.last_name', valueKey: 'customer_name', labelKey: 'dashboard.fields.customerLastName', type: 'categorical', listFilter: false },
      { key: 'gewaehrleistung_ends_on', labelKey: 'dashboard.fields.warrantyEnds', type: 'categorical', enumFormat: 'calendarDay', listFilter: false },
    ],
  },
]

export const dashboardWidgetSourcesByKey: Record<string, DashboardWidgetTableSource> = dashboardWidgetSourcesList.reduce(
  (accumulator, source) => {
    accumulator[source.sourceKey] = source
    return accumulator
  },
  {} as Record<string, DashboardWidgetTableSource>,
)

export function getDashboardWidgetSource<K extends keyof typeof dashboardWidgetSourcesByKey | string>(
  key: K,
): DashboardWidgetTableSource {
  const source = dashboardWidgetSourcesByKey[key]
  if (!source) {
    throw new Error(`Dashboard widget source with key "${key}" not found.`)
  }
  return source
}

export const DASHBOARD_WIDGET_SOURCE_WORKSHOP_ORDERS = getDashboardWidgetSource('workshop-orders')
export const DASHBOARD_WIDGET_SOURCE_PURCHASE_BILLS = getDashboardWidgetSource('purchase-bills')
export const DASHBOARD_WIDGET_SOURCE_PURCHASE_ORDERS = getDashboardWidgetSource('purchase-orders')
export const DASHBOARD_WIDGET_SOURCE_SALES_ORDERS = getDashboardWidgetSource('sales-orders')
export const DASHBOARD_WIDGET_SOURCE_INVENTORY = getDashboardWidgetSource('inventory')
export const DASHBOARD_WIDGET_SOURCE_CUSTOMERS = getDashboardWidgetSource('customers')
export const DASHBOARD_WIDGET_SOURCE_VENDORS = getDashboardWidgetSource('vendors')
export const DASHBOARD_WIDGET_SOURCE_VEHICLES = getDashboardWidgetSource('vehicles')

