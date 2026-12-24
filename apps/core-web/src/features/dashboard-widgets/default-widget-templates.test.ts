import { describe, expect, it } from 'vitest'
import workshopDe from '../../../../../locales/de/workshop.json' with { type: 'json' }
import workshopEn from '../../../../../locales/en/workshop.json' with { type: 'json' }
import { can, toAccess } from '@/access/access'
import { accessForRole } from '@/access/test-access'
import { DASHBOARD_SOURCE_CHOICES, DASHBOARD_WIDGET_TEMPLATES, defaultWidgetsForAccess, withCurrentTemplateHref } from './default-widget-templates'
import { filterWidgetRows, resolveWidgetRequest } from './data-source-registry'

const keys = (access: Parameters<typeof defaultWidgetsForAccess>[0]) => defaultWidgetsForAccess(access).map((widget) => widget.templateKey)

describe('defaultWidgetsForAccess', () => {
  it('WHEN a member may read and work workshop orders THEN the service advisor set is put in, in order', () => {
    const access = toAccess({ permissions: ['workshop.order.read', 'workshop.order.update'], uiProfile: 'STANDARD', permissionsVersion: 'v1' })
    expect(keys(access)).toEqual(['workshopToday', 'workshopReady', 'workshopOverdue', 'workshopPickupToday', 'workshopEstimatePending', 'workshopWaiting'])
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
    expect(keys(accessForRole('ACCOUNTING'))).toEqual([
      'invoicesOverdue',
      'purchaseBillsDue',
      'bankOpenLines',
      'dunningDue',
      'invoicesOpen',
      'purchaseBillsOpen',
    ])
    expect(keys(accessForRole('SALES'))).not.toContain('invoicesOverdue')
    expect(keys(accessForRole('TECH'))).toEqual([])
  })

  it('WHEN ACCOUNTING adds a widget THEN the invoices source is offered, only with the read permission', () => {
    const offered = (access: Parameters<typeof defaultWidgetsForAccess>[0]) =>
      DASHBOARD_SOURCE_CHOICES.filter((choice) => can(access, choice.permission)).map((choice) => choice.sourceKey)
    expect(offered(accessForRole('ACCOUNTING'))).toContain('invoices')
    expect(offered(accessForRole('TECH'))).not.toContain('invoices')
  })

  it('WHEN the member is SALES THEN the counter set comes without open supplier bills (AUT-2860)', () => {
    expect(keys(accessForRole('SALES'))).toEqual([
      'workshopToday',
      'workshopReady',
      'workshopOverdue',
      'workshopPickupToday',
      'workshopEstimatePending',
      'workshopWaiting',
      'workshopByStatus',
      'gewaehrleistungDue',
    ])
    expect(keys(accessForRole('OWNER'))).toContain('purchaseBillsOpen')
  })

  it('WHEN a member lacks the source permission THEN that widget is left out', () => {
    const access = toAccess({ permissions: ['purchase.invoice.read', 'purchase.invoice.pay'], uiProfile: 'STANDARD', permissionsVersion: 'v2' })
    expect(keys(access)).toEqual(['purchaseBillsOpen'])
  })

  it('WHEN a member may read Gewährleistung THEN the due widget is put in (role matrix: SALES yes, ACCOUNTING no)', () => {
    const access = toAccess({ permissions: ['vehicle_stock.gewaehrleistung.read'], uiProfile: 'STANDARD', permissionsVersion: 'v4' })
    expect(keys(access)).toEqual(['gewaehrleistungDue'])
    expect(keys(accessForRole('SALES'))).toContain('gewaehrleistungDue')
    expect(keys(accessForRole('ACCOUNTING'))).not.toContain('gewaehrleistungDue')
  })

  it('WHEN the capacity permission is held too THEN the open-orders status widget is added', () => {
    const access = toAccess({
      permissions: ['workshop.order.read', 'workshop.capacity.read'],
      uiProfile: 'STANDARD',
      permissionsVersion: 'v3',
    })
    expect(keys(access)).toContain('workshopByStatus')
  })
})

describe('default widget titles', () => {
  const counterTitles = (titles: Record<string, string>) =>
    ['workshopPickupToday', 'workshopEstimatePending', 'workshopWaiting'].map((key) => titles[key])

  it.each([
    ['DE', workshopDe.dashboard.templates, ['Abholung heute zugesagt', 'KVA wartet auf Antwort', 'Wartet (Teile/Kunde)']],
    ['EN', workshopEn.dashboard.templates, ['Pickup promised today', 'Estimate awaiting reply', 'Waiting (parts/customer)']],
  ])('WHEN the language is %s THEN the counter widgets have their titles (AUT-2860)', (_language, titles, expected) => {
    expect(counterTitles(titles)).toEqual(expected)
  })
})

describe('invoice default widget requests', () => {
  const requestFor = (key: string) => resolveWidgetRequest(DASHBOARD_WIDGET_TEMPLATES.find((template) => template.templateKey === key)?.href ?? '')

  it.each([
    ['invoicesOverdue', 'OVERDUE'],
    ['invoicesOpen', 'OPEN'],
  ])('WHEN %s loads THEN the API gets one cursor page filtered by status %s and no row is filtered again on the client', (key, status) => {
    const request = requestFor(key)
    const url = new URL(request?.apiUrl ?? '', 'http://localhost')
    expect(url.pathname).toBe('/api/sales/invoices')
    expect(url.searchParams.get('pagination')).toBe('cursor')
    expect(url.searchParams.get('limit')).toBe('25')
    expect(url.searchParams.get('status')).toBe(status)
    expect(request?.queryParams.filters).toEqual([])
    expect(request?.hasClientOnlyFilters).toBe(false)
  })
})

describe('workshop default widget requests', () => {
  const workshopTemplates = DASHBOARD_WIDGET_TEMPLATES.filter((template) => template.sourceKey === 'workshop-orders')

  it('WHEN the today widget loads THEN the API gets statuses and "today" for the site, nothing is filtered twice on the client (AUT-2872)', () => {
    const today = workshopTemplates.find((template) => template.templateKey === 'workshopToday')
    const request = resolveWidgetRequest(today?.href ?? '', '2026-12-20')
    const url = new URL(request?.apiUrl ?? '', 'http://localhost')
    expect(url.searchParams.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS')
    expect(url.searchParams.get('workshopDay')).toBe('today')
    // AUT-4022: with everything still owed from before today.
    expect(url.searchParams.get('includeDue')).toBe('true')
    expect(url.searchParams.get('scheduledFrom')).toBeNull()
    expect(request?.queryParams.filters).toEqual([])
    expect(request?.hasClientOnlyFilters).toBe(false)
  })

  it('WHEN the overdue widget loads THEN only an upper bound before today is sent', () => {
    const overdue = workshopTemplates.find((template) => template.templateKey === 'workshopOverdue')
    const url = new URL(resolveWidgetRequest(overdue?.href ?? '', '2026-12-20')?.apiUrl ?? '', 'http://localhost')
    expect(url.searchParams.get('scheduledFrom')).toBeNull()
    expect(url.searchParams.get('scheduledBefore')).toBe('2026-12-19T23:00:00.000Z')
  })

  it('WHEN the status widget loads THEN the API gets only the open statuses, no invoiced or cancelled orders (AUT-2863)', () => {
    const byStatus = workshopTemplates.find((template) => template.templateKey === 'workshopByStatus')
    const request = resolveWidgetRequest(byStatus?.href ?? '')
    expect(new URL(request?.apiUrl ?? '', 'http://localhost').searchParams.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED')
    expect(request?.queryParams.filters).toEqual([])
  })

  it('WHEN the ready widget loads THEN it asks the API for cars ready for pickup, without a status list (AUT-2849)', () => {
    const ready = workshopTemplates.find((template) => template.templateKey === 'workshopReady')
    const params = new URL(resolveWidgetRequest(ready?.href ?? '')?.apiUrl ?? '', 'http://localhost').searchParams
    expect(params.get('readyForPickup')).toBe('true')
    expect(params.get('statuses')).toBeNull()
  })

  it('WHEN a today widget was stored before AUT-2872 THEN it is read with the today view, which holds walk-ins; own names stay', () => {
    const open = '/workshop/orders?filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS'
    const old = `${open}&filter_scheduled_from=today&filter_scheduled_before=tomorrow`
    for (const name of ['workshopToday', 'Heute geplant', 'Planned today']) {
      expect(withCurrentTemplateHref({ name, href: old }).href).toBe('/workshop/orders?filter_status=today')
    }
    expect(withCurrentTemplateHref({ name: 'Meine Termine', href: old }).href).toBe(old)
  })

  it('WHEN a ready widget was stored before AUT-2849 THEN it is read with the pickup link; own names stay', () => {
    const old = '/workshop/orders?filter_statuses=COMPLETED'
    expect(withCurrentTemplateHref({ name: 'workshopReady', href: old }).href).toBe('/workshop/orders?filter_status=pickup')
    for (const title of ['Fertig zur Abholung', 'Ready for pickup']) {
      expect(withCurrentTemplateHref({ name: title, href: old }).href).toBe('/workshop/orders?filter_status=pickup')
    }
    expect(withCurrentTemplateHref({ name: 'Zu verrechnen', href: old }).href).toBe(old)
    expect(withCurrentTemplateHref({ name: 'workshopReady', href: '/workshop/orders' }).href).toBe('/workshop/orders')
  })

  const urlFor = (key: string, today: string) => {
    const template = workshopTemplates.find((entry) => entry.templateKey === key)
    const request = resolveWidgetRequest(template?.href ?? '', today)
    expect(request?.queryParams.filters).toEqual([])
    expect(request?.hasClientOnlyFilters).toBe(false)
    expect(request?.unsupportedFilters).toEqual([])
    return new URL(request?.apiUrl ?? '', 'http://localhost')
  }

  it('WHEN the pickup widget loads THEN the API gets the Vienna day as pickup range and no cancelled orders (AUT-2860)', () => {
    const url = urlFor('workshopPickupToday', '2026-12-20')
    expect(url.searchParams.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED,INVOICED')
    expect(url.searchParams.get('pickupFrom')).toBe('2026-12-19T23:00:00.000Z')
    expect(url.searchParams.get('pickupBefore')).toBe('2026-12-20T23:00:00.000Z')
    expect(url.searchParams.get('scheduledFrom')).toBeNull()
  })

  it('WHEN the estimate widget loads THEN only open orders with an unanswered estimate are asked for (AUT-2860)', () => {
    const url = urlFor('workshopEstimatePending', '2026-12-20')
    expect(url.searchParams.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS')
    expect(url.searchParams.get('estimateStates')).toBe('PENDING')
  })

  it('WHEN the waiting widget loads THEN the API gets the same filters as the list quick filter (AUT-2860)', () => {
    const url = urlFor('workshopWaiting', '2026-12-20')
    expect(url.searchParams.get('statuses')).toBe('SCHEDULED,INTAKE,IN_PROGRESS')
    expect(url.searchParams.get('waitingTasks')).toBe('true')
  })
})

describe('parts clerk templates (AUT-2861)', () => {
  const PARTS_KEYS = ['partsShortages', 'purchaseOrdersOverdue', 'pickingToday', 'stockTransfersOpen']
  const keysFor = (role: Parameters<typeof accessForRole>[0], employeeRole?: Parameters<typeof defaultWidgetsForAccess>[1]) =>
    defaultWidgetsForAccess(accessForRole(role), employeeRole).map((widget) => widget.templateKey)

  it('WHEN a SALES member has the function parts clerk THEN only the parts widgets are put in, in order', () => {
    expect(keysFor('SALES', 'PARTS_CLERK')).toEqual(PARTS_KEYS)
  })

  it('WHEN the function is service advisor or unknown THEN no parts widget is put in', () => {
    for (const employeeRole of ['SERVICE_ADVISOR', undefined] as const) {
      const keys = keysFor('SALES', employeeRole)
      expect(keys).toContain('workshopToday')
      expect(keys.filter((key) => PARTS_KEYS.includes(key ?? ''))).toEqual([])
    }
  })

  it('WHEN a parts clerk may read none of the parts sources THEN the general templates apply (role matrix)', () => {
    expect(keysFor('ACCOUNTING', 'PARTS_CLERK')).toEqual(keysFor('ACCOUNTING'))
    expect(keysFor('TECH', 'PARTS_CLERK')).toEqual([])
  })

  it('WHEN the parts widgets load THEN each asks the endpoint of its target list', () => {
    const urls = defaultWidgetsForAccess(accessForRole('SALES'), 'PARTS_CLERK').map((widget) => resolveWidgetRequest(widget.href)?.apiUrl)
    expect(urls[0]).toBe('/api/parts-requisitions/shortages')
    expect(new URL(urls[1] ?? '', 'http://localhost').searchParams.get('status')).toBe('OVERDUE')
    expect(urls[2]).toBe('/api/workshop/pick-list?page=1&pageSize=100&when=today')
    expect(urls[3]).toBe('/api/stock-transfers')
  })

  it.each([
    ['/workshop/pick-list?when=tomorrow', 'tomorrow'],
    ['/workshop/pick-list?when=next-week', null],
    ['/workshop/pick-list', null],
  ])('WHEN a pick list widget links to %s THEN it asks the API for the day %s, as the list does', (href, when) => {
    const apiUrl = resolveWidgetRequest(href)?.apiUrl ?? ''
    expect(new URL(apiUrl, 'http://localhost').searchParams.get('when')).toBe(when)
  })

  it('WHEN the transfer widget counts THEN it keeps the open transfers with a step for the active site, as the list does', () => {
    // Everything shipped is still to be received, so the destination site has a step (AUT-3543).
    const lines = [{ shippedQty: '2', receivedQty: '0', returnedQty: '0', returningQty: '0' }]
    const row = (id: string, status: string, fromSiteId: string, toSiteId: string) => ({ id, status, fromSiteId, toSiteId, lines })
    const rows = [
      row('approved-from-here', 'APPROVED', 'site-1', 'site-2'),
      row('shipped-to-here', 'SHIPPED', 'site-2', 'site-1'),
      row('shipped-away', 'SHIPPED', 'site-1', 'site-2'),
      row('done', 'COMPLETED', 'site-2', 'site-1'),
      row('other-sites', 'APPROVED', 'site-2', 'site-3'),
    ]
    const request = resolveWidgetRequest('/stock-transfers?filter_todo=1')
    expect(filterWidgetRows(rows, request, { activeSiteId: 'site-1' })).toEqual([rows[0], rows[1]])
    expect(request?.unsupportedFilters).toEqual([])
  })
})
