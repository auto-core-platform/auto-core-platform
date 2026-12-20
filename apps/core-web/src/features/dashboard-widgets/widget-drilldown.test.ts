import { describe, expect, it } from 'vitest'
import { dashboardWidgetSourcesByKey } from '@/features/dashboard-widgets/sources'
import { resolveWidgetRequest } from '@/features/dashboard-widgets/data-source-registry'
import { canDrillDown, groupableFields, segmentHref } from '@/features/dashboard-widgets/widget-drilldown'

/**
 * `filter_<field>` values the list page behind a source narrows by: a grouping outside this table would open the
 * unfiltered list (AUT-2847). Add a field here only together with the list reading it.
 */
const LIST_FILTERS: Record<string, string[]> = {
  'workshop-orders': ['order_number', 'customer.last_name', 'vehicle.make', 'status'],
  'purchase-bills': ['vendor_invoice_number', 'status'],
  invoices: ['invoice_number', 'customer.last_name', 'status'],
  'purchase-orders': ['order_number', 'status'],
  'sales-orders': ['order_number', 'customer.last_name', 'status'],
  inventory: ['name', 'brand'],
  customers: ['type'],
  vendors: ['name', 'email', 'account_number'],
  vehicles: ['make', 'model', 'plate', 'year'],
  'pickerl-due': ['plate', 'vehicle', 'customer', 'status', 'pickerl_due.due_month'],
  'gewaehrleistung-due': ['vehicle.plate', 'customer.last_name', 'gewaehrleistung_ends_on'],
}

describe('widget drill-down (AUT-2847)', () => {
  const sources = Object.values(dashboardWidgetSourcesByKey)

  it('covers every source in the matrix', () => {
    expect(Object.keys(LIST_FILTERS).sort()).toEqual(sources.map((source) => source.sourceKey).sort())
  })

  it.each(sources.map((source) => [source.sourceKey, source] as const))(
    '%s: every offered grouping is a field its list filters by',
    (key, source) => {
      for (const field of groupableFields(source)) {
        expect(LIST_FILTERS[key], `${key}.${field.key}`).toContain(field.key)
      }
    },
  )

  it('does not offer the groupings the list cannot filter', () => {
    const offered = (key: string) => groupableFields(dashboardWidgetSourcesByKey[key]).map((field) => field.key)
    expect(offered('inventory')).toEqual(['name', 'brand'])
    expect(offered('customers')).toEqual(['type'])
    expect(offered('purchase-bills')).not.toContain('vendor.name')
    expect(offered('purchase-orders')).not.toContain('vendor.name')
  })

  it('opens a segment only for statuses the list shows exactly', () => {
    const orders = dashboardWidgetSourcesByKey['purchase-orders']
    expect(canDrillDown(orders, 'status', 'DRAFT')).toBe(true)
    expect(canDrillDown(orders, 'status', 'PARTIAL')).toBe(false)
    const bills = dashboardWidgetSourcesByKey['purchase-bills']
    expect(canDrillDown(bills, 'status', 'POSTED')).toBe(true)
    expect(canDrillDown(bills, 'status', 'UNKNOWN')).toBe(false)
    expect(canDrillDown(dashboardWidgetSourcesByKey.inventory, 'brand', 'Porsche')).toBe(true)
    expect(canDrillDown(dashboardWidgetSourcesByKey.inventory, 'status', 'IN_STOCK')).toBe(false)
  })

  it('builds the brand segment link the parts list reads', () => {
    const href = segmentHref('/inventory', 'brand', 'Porsche')
    expect(href).toBe('/inventory?filter_brand=Porsche')
    // The widget request of that link carries the brand to the API, like the list does.
    expect(resolveWidgetRequest(href)?.apiUrl).toContain('brand=Porsche')
  })
})
