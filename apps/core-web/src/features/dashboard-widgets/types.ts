import type { PermissionId } from '@/access/access'

export type DashboardSourceLabelKey =
  | 'dashboard.sources.credit-notes'
  | 'dashboard.sources.estimates'
  | 'dashboard.sources.customers'
  | 'dashboard.sources.gewaehrleistung-due'
  | 'dashboard.sources.inventory'
  | 'dashboard.sources.invoices'
  | 'dashboard.sources.parts-shortages'
  | 'dashboard.sources.pickerl-due'
  | 'dashboard.sources.purchase-bills'
  | 'dashboard.sources.purchase-orders'
  | 'dashboard.sources.sales-orders'
  | 'dashboard.sources.stock-transfers'
  | 'dashboard.sources.vehicles'
  | 'dashboard.sources.vendors'
  | 'dashboard.sources.workshop-pick-list'
  | 'dashboard.sources.workshop-orders'

export type DashboardFieldLabelKey =
  | 'dashboard.fields.accountNumber'
  | 'dashboard.fields.billNumber'
  | 'dashboard.fields.brand'
  | 'dashboard.fields.city'
  | 'dashboard.fields.creditNoteNumber'
  | 'dashboard.fields.estimateNumber'
  | 'dashboard.fields.toSite'
  | 'dashboard.fields.customer'
  | 'dashboard.fields.customerLastName'
  | 'dashboard.fields.description'
  | 'dashboard.fields.dueMonth'
  | 'dashboard.fields.email'
  | 'dashboard.fields.fromSite'
  | 'dashboard.fields.invoiceNumber'
  | 'dashboard.fields.items'
  | 'dashboard.fields.lastName'
  | 'dashboard.fields.make'
  | 'dashboard.fields.model'
  | 'dashboard.fields.name'
  | 'dashboard.fields.orderNumber'
  | 'dashboard.fields.orderNumberShort'
  | 'dashboard.fields.outstandingAmount'
  | 'dashboard.fields.partNumber'
  | 'dashboard.fields.plate'
  | 'dashboard.fields.price'
  | 'dashboard.fields.status'
  | 'dashboard.fields.totalAmount'
  | 'dashboard.fields.transferNumber'
  | 'dashboard.fields.type'
  | 'dashboard.fields.vehicle'
  | 'dashboard.fields.vehicleMake'
  | 'dashboard.fields.vendor'
  | 'dashboard.fields.warrantyEnds'
  | 'dashboard.fields.year'

export type DashboardWidgetTemplateKey =
  | 'workshopToday'
  | 'workshopReady'
  | 'workshopOverdue'
  | 'workshopPickupToday'
  | 'workshopEstimatePending'
  | 'workshopWaiting'
  | 'workshopByStatus'
  | 'purchaseBillsOpen'
  | 'invoicesOverdue'
  | 'invoicesOpen'
  | 'purchaseBillsDue'
  | 'bankOpenLines'
  | 'dunningDue'
  | 'gewaehrleistungDue'
  | 'partsShortages'
  | 'purchaseOrdersOverdue'
  | 'pickingToday'
  | 'stockTransfersOpen'

export type DashboardWidgetDisplayType = 'list' | 'donut' | 'metric'
export type DashboardWidgetMetricCalculation = 'count' | 'sum'

export type DashboardWidgetFieldType = 'categorical' | 'number' | 'currency'

/** Wire values of this field are enum codes; the widget shows the label the source list shows. */
export type DashboardWidgetEnumFormat = 'status' | 'estimateStatus' | 'pickerlStatus' | 'customerType' | 'isoMonth' | 'calendarDay'

export interface DashboardWidgetFieldDefinition {
  key: string
  labelKey: DashboardFieldLabelKey
  type: DashboardWidgetFieldType
  enumFormat?: DashboardWidgetEnumFormat
  /**
   * What the list behind the source does with `filter_<key>=<value>` from a donut segment. Omitted: it filters by any
   * value. `false`: it cannot filter by this field, so the field is not offered as a grouping. A function: it only
   * filters by the values it accepts; other segments are not clickable.
   */
  listFilter?: false | ((value: string) => boolean)
  /** The list's own URL parameter for this field, when it is not `filter_<key>`. */
  listParam?: string
  /** Row field a donut reads instead of `key`, when the list filters by `key` but shows another value (customer name). */
  valueKey?: string
}

export interface DashboardWidgetTableSource {
  sourceKey: string
  labelKey: DashboardSourceLabelKey
  /** Read permission of the list behind the source; without it the list offers no dashboard button. */
  permission: PermissionId
  fields: DashboardWidgetFieldDefinition[]
  listPreviewFields: string[]
  /** Preview fields shown as a date or an open amount instead of the raw wire value. */
  previewFormats?: Record<string, 'dateTime' | 'dueDate' | 'openAmount'>
  /** Route of the record behind a list row; null when the row has no id. Omitted when the source has no detail page. */
  detailHref?: (row: unknown) => string | null
}

export interface DashboardWidget {
  id: string
  name: string
  sourceKey: string
  sourceLabel: string
  href: string
  displayType: DashboardWidgetDisplayType
  groupByField?: string
  metricCalculation?: DashboardWidgetMetricCalculation
  metricField?: string
  /** Set on role defaults: the title is translated from this key, so it follows the language. */
  templateKey?: DashboardWidgetTemplateKey
  createdAt: string
}

