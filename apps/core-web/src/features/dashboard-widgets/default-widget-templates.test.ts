import { describe, expect, it } from 'vitest'
import { can, toAccess } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { DASHBOARD_SOURCE_CHOICES, DASHBOARD_WIDGET_TEMPLATES, defaultWidgetsForAccess } from './default-widget-templates'
import { filterWidgetRows, resolveWidgetRequest } from './data-source-registry'
import { normalizeWidgetRows } from './widget-row-normalizers'

const keys = (access: Parameters<typeof defaultWidgetsForAccess>[0]) => defaultWidgetsForAccess(access).map((widget) => widget.templateKey)

describe('defaultWidgetsForAccess', () => {
  it('WHEN a member may read and work workshop orders THEN the service advisor trio is put in, in order', () => {
    const access = toAccess({ permissions: ['workshop.order.read', 'workshop.order.update'], uiProfile: 'STANDARD', permissionsVersion: 'v1' })
    expect(keys(access)).toEqual(['workshopToday', 'workshopReady', 'workshopOverdue'])
  })

  it('WHEN a member may read nothing THEN no default widget is put in (role matrix)', () => {
    expect(keys(accessForRole(null))).toEqual([])
    expect(keys(toAccess({ permissions: [], uiProfile: 'NONE', permissionsVersion: 'v0' }))).toEqual([])
  })

  it('WHEN a member only reads workshop orders THEN the workshop day widgets are left out', () => {
    const access = toAccess({ permissions: ['workshop.order.read'], uiProfile: 'STANDARD', permissionsVersion: 'v5' })
    expect(keys(access)).toEqual([])
  })

  it('WHEN the member is ACCOUNTING THEN finance widgets come, no workshop day widgets (role matrix)', () => {
    expect(keys(accessForRole('ACCOUNTING'))).toEqual(['invoicesOverdue', 'invoicesOpen', 'purchaseBillsOpen'])
    expect(keys(accessForRole('SALES'))).toEqual(expect.arrayContaining(['workshopToday', 'workshopReady', 'workshopOverdue']))
    expect(keys(accessForRole('SALES'))).not.toContain('invoicesOverdue')
    expect(keys(accessForRole('TECH'))).toEqual([])
  })

  it('WHEN ACCOUNTING adds a widget THEN the invoices source is offered, only with the read permission', () => {
    const offered = (access: Parameters<typeof defaultWidgetsForAccess>[0]) =>
      DASHBOARD_SOURCE_CHOICES.filter((choice) => can(access, choice.permission)).map((choice) => choice.sourceKey)
    expect(offered(accessForRole('ACCOUNTING'))).toContain('invoices')
    expect(offered(accessForRole('TECH'))).not.toContain('invoices')
  })

  it('WHEN a member lacks the source permission THEN that widget is left out', () => {
    const access = toAccess({ permissions: ['purchase.invoice.read'], uiProfile: 'STANDARD', permissionsVersion: 'v2' })
    expect(keys(access)).toEqual(['purchaseBillsOpen'])
  })

  it('WHEN a member may read Gewährleistung THEN the due widget is put in (role matrix: SALES yes, ACCOUNTING no)', () => {
    const access = toAccess({ permissions: ['vehicle_stock.gewaehrleistung.read'], uiProfile: 'STANDARD', permissionsVersion: 'v4' })
    expect(keys(access)).toEqual(['gewaehrleistungDue'])
    expect(keys(accessForRole('SALES'))).toContain('gewaehrleistungDue')
    expect(keys(accessForRole('ACCOUNTING'))).not.toContain('gewaehrleistungDue')
  })

  it('WHEN the capacity permission is held too THEN the status donut is added', () => {
    const access = toAccess({
      permissions: ['workshop.order.read', 'workshop.capacity.read'],
      uiProfile: 'STANDARD',
      permissionsVersion: 'v3',
    })
    expect(keys(access)).toContain('workshopByStatus')
  })
})

describe('invoice default widget requests', () => {
  const rows = [
    { id: 'a', status: 'ISSUED', outstanding_amount: '10.00', due_date: '2020-01-01T00:00:00.000Z' },
    { id: 'b', status: 'ISSUED', outstanding_amount: '10.00', due_date: '2999-01-01T00:00:00.000Z' },
    { id: 'c', status: 'PAID', outstanding_amount: '0.00', due_date: '2020-01-01T00:00:00.000Z' },
    { id: 'd', status: 'DRAFT', outstanding_amount: '0.00', due_date: '2020-01-01T00:00:00.000Z' },
  ]
  const idsFor = (key: string) => {
    const href = DASHBOARD_WIDGET_TEMPLATES.find((template) => template.templateKey === key)?.href ?? ''
    const request = resolveWidgetRequest(href)
    expect(request?.apiUrl).toBe('/api/sales/invoices')
    return (filterWidgetRows(normalizeWidgetRows('invoices', rows), request) as { id: string }[]).map((row) => row.id)
  }

  it('WHEN the overdue widget loads THEN only open invoices past their due date count', () => {
    expect(idsFor('invoicesOverdue')).toEqual(['a'])
  })

  it('WHEN the open widget loads THEN every invoice with a balance is listed, paid and draft ones are not', () => {
    expect(idsFor('invoicesOpen')).toEqual(['a', 'b'])
  })
})

describe('workshop default widget requests', () => {
  const workshopTemplates = DASHBOARD_WIDGET_TEMPLATES.filter((template) => template.sourceKey === 'workshop-orders')

  it('WHEN the today widget loads THEN the API gets statuses and the local day range, nothing is filtered twice on the client', () => {
    const today = workshopTemplates.find((template) => template.templateKey === 'workshopToday')
    const request = resolveWidgetRequest(today?.href ?? '')
    const url = new URL(request?.apiUrl ?? '', 'http://localhost')
    expect(url.searchParams.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS')
    const from = new Date(url.searchParams.get('scheduledFrom') ?? '')
    const before = new Date(url.searchParams.get('scheduledBefore') ?? '')
    expect(from.getHours()).toBe(0)
    expect(before.getTime() - from.getTime()).toBeGreaterThanOrEqual(23 * 3600_000)
    expect(request?.queryParams.filters).toEqual([])
    expect(request?.hasClientOnlyFilters).toBe(false)
  })

  it('WHEN the overdue widget loads THEN only an upper bound before today is sent', () => {
    const overdue = workshopTemplates.find((template) => template.templateKey === 'workshopOverdue')
    const url = new URL(resolveWidgetRequest(overdue?.href ?? '')?.apiUrl ?? '', 'http://localhost')
    expect(url.searchParams.get('scheduledFrom')).toBeNull()
    expect(url.searchParams.get('scheduledBefore')).toBe(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()).toISOString())
  })

  it('WHEN the ready widget loads THEN it asks for completed orders', () => {
    const ready = workshopTemplates.find((template) => template.templateKey === 'workshopReady')
    expect(new URL(resolveWidgetRequest(ready?.href ?? '')?.apiUrl ?? '', 'http://localhost').searchParams.get('statuses')).toBe('COMPLETED')
  })
})
