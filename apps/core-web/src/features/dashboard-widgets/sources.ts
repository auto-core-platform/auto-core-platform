import { CREDIT_NOTE_STATUS_FILTERS } from '@/api/credit-note-status-filter'
import { PURCHASE_INVOICE_STATUS_FILTERS } from '@/api/purchase-invoice-filters'
import type { DashboardWidgetTableSource } from '@/features/dashboard-widgets/types'
import { ESTIMATE_STATUS_CHIPS } from '@/features/workshop/workshop-estimate-list-filters'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

/** Purchase order list status chips a segment can open exactly: the open chip also holds partially received orders. */
const PURCHASE_ORDER_SEGMENT_STATUSES: readonly string[] = ['DRAFT', 'COMPLETED', 'CANCELLED']

const isPurchaseOrderSegmentStatus = (value: string) => PURCHASE_ORDER_SEGMENT_STATUSES.includes(value)
const isCreditNoteSegmentStatus = (value: string) => (CREDIT_NOTE_STATUS_FILTERS as readonly string[]).includes(value)
const isEstimateSegmentStatus = (value: string) => (ESTIMATE_STATUS_CHIPS as readonly string[]).includes(value)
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
    permission: 'workshop.order.read',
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
    permission: 'purchase.invoice.read',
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
    permission: 'invoice.read',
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
    permission: 'parts.requisition.purchase',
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
    permission: 'workshop.order.read',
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
    sourceKey: 'purchase-orders',
    permission: 'purchase.order.read',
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
    permission: 'sales.order.read',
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
    permission: 'catalog.read',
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
    permission: 'customer.read',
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
    permission: 'vendor.read',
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
    permission: 'vehicle.read',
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
    permission: 'vehicle.pickerl.read',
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
    permission: 'vehicle_stock.gewaehrleistung.read',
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
  {
    sourceKey: 'credit-notes',
    permission: 'credit_note.read',
    detailHref: detailRoute('/finance/credit-notes'),
    labelKey: 'dashboard.sources.credit-notes',
    listPreviewFields: ['creditNumber', 'customerName', 'status'],
    fields: [
      { key: 'creditNumber', labelKey: 'dashboard.fields.creditNoteNumber', type: 'categorical', listFilter: false },
      { key: 'customerName', labelKey: 'dashboard.fields.customer', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status', listFilter: isCreditNoteSegmentStatus },
      { key: 'totalGross', labelKey: 'dashboard.fields.totalAmount', type: 'currency' },
    ],
  },
  {
    sourceKey: 'estimates',
    permission: 'workshop.estimate.read',
    detailHref: (row) => {
      const estimate = row as { order_id?: unknown; version?: unknown } | null
      if (typeof estimate?.order_id !== 'string') return null
      return `${APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', encodeURIComponent(estimate.order_id))}#estimate-version-${Number(estimate.version)}`
    },
    labelKey: 'dashboard.sources.estimates',
    listPreviewFields: ['estimate_number', 'customer_name', 'status'],
    fields: [
      { key: 'estimate_number', labelKey: 'dashboard.fields.estimateNumber', type: 'categorical', listFilter: false },
      { key: 'customer_name', labelKey: 'dashboard.fields.customer', type: 'categorical', listFilter: false },
      {
        key: 'status',
        labelKey: 'dashboard.fields.status',
        type: 'categorical',
        enumFormat: 'estimateStatus',
        listParam: 'status',
        listFilter: isEstimateSegmentStatus,
      },
      { key: 'total_gross', labelKey: 'dashboard.fields.totalAmount', type: 'currency' },
    ],
  },
  {
    sourceKey: 'stock-transfers',
    permission: 'stock.transfer.read',
    detailHref: detailRoute('/stock-transfers'),
    labelKey: 'dashboard.sources.stock-transfers',
    listPreviewFields: ['transferNumber', 'fromSiteName', 'toSiteName', 'status'],
    fields: [
      { key: 'transferNumber', labelKey: 'dashboard.fields.transferNumber', type: 'categorical', listFilter: false },
      { key: 'fromSiteName', labelKey: 'dashboard.fields.fromSite', type: 'categorical', listFilter: false },
      { key: 'toSiteName', labelKey: 'dashboard.fields.toSite', type: 'categorical', listFilter: false },
      { key: 'status', labelKey: 'dashboard.fields.status', type: 'categorical', enumFormat: 'status' },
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
export const DASHBOARD_WIDGET_SOURCE_INVOICES = getDashboardWidgetSource('invoices')
export const DASHBOARD_WIDGET_SOURCE_PICKERL_DUE = getDashboardWidgetSource('pickerl-due')
export const DASHBOARD_WIDGET_SOURCE_GEWAEHRLEISTUNG_DUE = getDashboardWidgetSource('gewaehrleistung-due')
export const DASHBOARD_WIDGET_SOURCE_CREDIT_NOTES = getDashboardWidgetSource('credit-notes')
export const DASHBOARD_WIDGET_SOURCE_ESTIMATES = getDashboardWidgetSource('estimates')
export const DASHBOARD_WIDGET_SOURCE_STOCK_TRANSFERS = getDashboardWidgetSource('stock-transfers')
