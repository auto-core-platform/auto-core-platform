import { describe, expect, it } from 'vitest'
import { toAccess } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { DASHBOARD_WIDGET_TEMPLATES, defaultWidgetsForAccess } from './default-widget-templates'
import { resolveWidgetRequest } from './data-source-registry'

const keys = (access: Parameters<typeof defaultWidgetsForAccess>[0]) => defaultWidgetsForAccess(access).map((widget) => widget.templateKey)

describe('defaultWidgetsForAccess', () => {
  it('WHEN a member may read workshop orders THEN the service advisor trio is put in, in order', () => {
    const access = toAccess({ permissions: ['workshop.order.read'], uiProfile: 'STANDARD', permissionsVersion: 'v1' })
    expect(keys(access)).toEqual(['workshopToday', 'workshopReady', 'workshopOverdue'])
  })

  it('WHEN a member may read nothing THEN no default widget is put in (role matrix)', () => {
    expect(keys(accessForRole(null))).toEqual([])
    expect(keys(toAccess({ permissions: [], uiProfile: 'NONE', permissionsVersion: 'v0' }))).toEqual([])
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
