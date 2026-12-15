export type DashboardSourceLabelKey =
  | 'dashboard.sources.customers'
  | 'dashboard.sources.gewaehrleistung-due'
  | 'dashboard.sources.inventory'
  | 'dashboard.sources.invoices'
  | 'dashboard.sources.pickerl-due'
  | 'dashboard.sources.purchase-bills'
  | 'dashboard.sources.purchase-orders'
  | 'dashboard.sources.sales-orders'
  | 'dashboard.sources.vehicles'
  | 'dashboard.sources.vendors'
  | 'dashboard.sources.workshop-orders'

export type DashboardFieldLabelKey =
  | 'dashboard.fields.accountNumber'
  | 'dashboard.fields.billNumber'
  | 'dashboard.fields.brand'
  | 'dashboard.fields.city'
  | 'dashboard.fields.customer'
  | 'dashboard.fields.customerLastName'
  | 'dashboard.fields.description'
  | 'dashboard.fields.dueMonth'
  | 'dashboard.fields.email'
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
  | 'workshopByStatus'
  | 'purchaseBillsOpen'
  | 'invoicesOverdue'
  | 'invoicesOpen'
  | 'gewaehrleistungDue'

export type DashboardWidgetDisplayType = 'list' | 'donut' | 'metric'
export type DashboardWidgetMetricCalculation = 'count' | 'sum'

export type DashboardWidgetFieldType = 'categorical' | 'number' | 'currency'

/** Wire values of this field are enum codes; the widget shows the label the source list shows. */
export type DashboardWidgetEnumFormat = 'status' | 'pickerlStatus' | 'customerType' | 'isoMonth'

export interface DashboardWidgetFieldDefinition {
  key: string
  labelKey: DashboardFieldLabelKey
  type: DashboardWidgetFieldType
  enumFormat?: DashboardWidgetEnumFormat
}

export interface DashboardWidgetTableSource {
  sourceKey: string
  labelKey: DashboardSourceLabelKey
  fields: DashboardWidgetFieldDefinition[]
  listPreviewFields: string[]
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

