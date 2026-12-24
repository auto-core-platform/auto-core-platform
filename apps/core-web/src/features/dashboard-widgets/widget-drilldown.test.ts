import { describe, expect, it } from 'vitest'
import { creditNoteStatusFilter } from '@/api/credit-note-status-filter'
import { customerListFilters } from '@/api/customer-list'
import { resolveListSearch } from '@/api/data-table-query'
import { splitInvoiceStatusFilter } from '@/api/invoice-list'
import { purchaseInvoiceStatusFilter } from '@/api/purchase-invoice-filters'
import { purchaseOrderStatusFilter } from '@/api/purchase-order-status-filter'
import { salesOrderFilters } from '@/api/sales-order-list'
import { VEHICLE_SEARCH_FILTER_FIELDS } from '@/api/vehicle-list'
import { vendorFilters } from '@/api/vendor-list'
import { WORKSHOP_ORDER_SEARCH_FILTER_FIELDS } from '@/api/workshop'
import { resolveWorkshopOrderQuickFilter } from '@/api/workshop-order-filters'
import { buildPickerlDueQueryParams } from '@/components/vehicles/pickerl-due-columns'
import { resolveWidgetRequest } from '@/features/dashboard-widgets/data-source-registry'
import { dashboardWidgetSourcesByKey } from '@/features/dashboard-widgets/sources'
import { parseDataTableQueryParams } from '@/features/dashboard-widgets/utils'
import { canDrillDown, groupableFields, segmentHref } from '@/features/dashboard-widgets/widget-drilldown'
import { parseEstimateListView } from '@/features/workshop/workshop-estimate-list-filters'
import { effectiveTransferStatuses, listStatusFilterValue } from '@/pages/stock-transfers/stock-transfer-list-filters'
import type { DataTableQueryParams } from '@/hooks/useDataTableQuery'

/**
 * The segment link of a field goes through the filter reading of the list behind the source (the list's own exported
 * helper, not a copy of its fields) and must come out as that value (AUT-2847). A grouping without an entry here is
 * a field its list ignores and must be `listFilter: false`.
 */
type Reader = (query: DataTableQueryParams, field: string, searchParams: URLSearchParams) => string | undefined
const searchReader = (fallbacks: string[]): Reader => (query) => resolveListSearch(query, fallbacks)
const exactFilter = (field: string): Reader => (query) => query.filters.find((filter) => filter.field === field)?.value
const LIST_READERS: Record<string, Record<string, Reader>> = {
  'workshop-orders': {
    ...Object.fromEntries(
      ['order_number', 'customer.last_name', 'vehicle.make'].map((field) => [field, searchReader(WORKSHOP_ORDER_SEARCH_FILTER_FIELDS)]),
    ),
    status: (query) => resolveWorkshopOrderQuickFilter(query).filters.find((filter) => filter.field === 'statuses')?.value,
  },
  'purchase-bills': { status: (query) => purchaseInvoiceStatusFilter(query) },
  invoices: { status: (query) => splitInvoiceStatusFilter(query.filters).single },
  'purchase-orders': { status: (query) => purchaseOrderStatusFilter(query) },
  'sales-orders': { status: (query) => salesOrderFilters(query).status },
  // The parts list reads `filter_brand` inline (InventoryList); the e2e spec drives the real list.
  inventory: { brand: exactFilter('brand') },
  customers: { type: (query) => customerListFilters(query, {}).type },
  vendors: { name: (query) => vendorFilters(query, false).search },
  vehicles: Object.fromEntries(['make', 'model', 'plate'].map((field) => [field, searchReader(VEHICLE_SEARCH_FILTER_FIELDS)])),
  'pickerl-due': {
    status: (query) =>
      buildPickerlDueQueryParams({}, query.filters.map((filter) => ({ id: filter.field, value: filter.value }))).status,
  },
  'gewaehrleistung-due': {},
  'parts-shortages': {},
  'workshop-pick-list': {},
  'credit-notes': { status: (query) => creditNoteStatusFilter(query) },
  // The estimates list reads its own `status` parameter.
  estimates: { status: (_query, _field, searchParams) => parseEstimateListView(searchParams).statuses.join(',') },
  'stock-transfers': {
    status: (query) =>
      effectiveTransferStatuses(listStatusFilterValue(query.filters.map((filter) => ({ id: filter.field, value: filter.value }))))?.join(','),
  },
}

/** Values a segment of a field can carry; the status of purchase lists is only drillable for the values it shows. */
const SAMPLE: Record<string, string> = {
  'workshop-orders.status': 'INTAKE',
  'purchase-bills.status': 'POSTED',
  'purchase-orders.status': 'DRAFT',
  'invoices.status': 'PAID',
  'pickerl-due.status': 'DUE_SOON',
  'credit-notes.status': 'DRAFT',
  'estimates.status': 'SENT',
  'stock-transfers.status': 'SHIPPED',
}

describe('widget drill-down (AUT-2847)', () => {
  const sources = Object.values(dashboardWidgetSourcesByKey)

  it('covers every source', () => {
    expect(Object.keys(LIST_READERS).sort()).toEqual(sources.map((source) => source.sourceKey).sort())
  })

  it.each(sources.map((source) => [source.sourceKey, source] as const))(
    '%s: every offered grouping reaches its list as the segment value',
    (key, source) => {
      const offered = groupableFields(source).map((field) => field.key)
      // No grouping is offered that the list cannot read, and every list reading is offered.
      expect(offered.sort()).toEqual(Object.keys(LIST_READERS[key]).sort())
      for (const field of offered) {
        const value = SAMPLE[`${key}.${field}`] ?? 'Segment Wert'
        expect(canDrillDown(source, field, value), `${key}.${field}`).toBe(true)
        const url = new URL(segmentHref(`/${key}`, field, value, source.fields.find((candidate) => candidate.key === field)?.listParam), 'http://localhost')
        const query = { ...parseDataTableQueryParams(url.searchParams), page: 1, pageSize: 10 }
        expect(LIST_READERS[key][field](query, field, url.searchParams), `${key}.${field}`).toBe(value)
      }
    },
  )

  it('opens a segment only for statuses the list shows exactly', () => {
    const orders = dashboardWidgetSourcesByKey['purchase-orders']
    expect(canDrillDown(orders, 'status', 'DRAFT')).toBe(true)
    expect(canDrillDown(orders, 'status', 'PARTIAL')).toBe(false)
    const bills = dashboardWidgetSourcesByKey['purchase-bills']
    expect(canDrillDown(bills, 'status', 'POSTED')).toBe(true)
    expect(canDrillDown(bills, 'status', 'UNKNOWN')).toBe(false)
    expect(canDrillDown(dashboardWidgetSourcesByKey.inventory, 'status', 'IN_STOCK')).toBe(false)
  })

  it('WHEN a segment has no value THEN no source drills down on it', () => {
    for (const source of sources) {
      for (const field of groupableFields(source)) {
        expect(canDrillDown(source, field.key, ''), `${source.sourceKey}.${field.key}`).toBe(false)
      }
    }
  })

  it('builds the brand segment link the parts list reads', () => {
    const href = segmentHref('/inventory', 'brand', 'Porsche')
    expect(href).toBe('/inventory?filter_brand=Porsche')
    expect(resolveWidgetRequest(href)?.apiUrl).toContain('brand=Porsche')
  })
})
