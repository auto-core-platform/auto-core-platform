import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchCursorPageWithCount } from '@/api/cursor-list'
import { fetchWidgetRows, filterWidgetRows, resolveWidgetRequest, widgetHrefForList } from './data-source-registry'
import { dashboardWidgetSourcesByKey } from './sources'
import { describeWidgetFilters } from './widget-filter-name'
import { i18n } from '@/lib/i18n'

vi.mock('@/api/client', () => ({ fetchWithAuth: vi.fn() }))
vi.mock('@/api/cursor-list', () => ({ fetchCursorPageWithCount: vi.fn() }))

afterEach(() => vi.clearAllMocks())

const params = (href: string) => {
  const url = new URL(resolveWidgetRequest(href)?.apiUrl ?? '', 'http://localhost')
  return { path: url.pathname, query: Object.fromEntries(url.searchParams) }
}

/** AUT-2865: a widget made from a list asks the API for what the list shows. */
describe('widget requests of the lists that got the dashboard button (AUT-2865)', () => {
  it('WHEN the invoice list is filtered THEN the widget sends the known statuses and the trimmed search', () => {
    expect(params('/sales/invoices?filter_status=overdue,bogus&search=%20Huber%20').query).toMatchObject({ status: 'OVERDUE', search: 'Huber' })
  })

  it('WHEN the Pickerl list has no filter THEN the saved link and the request carry its 30-day default', () => {
    const href = widgetHrefForList('pickerl-due', '/vehicles/pickerl-due')
    expect(href).toBe('/vehicles/pickerl-due?filter_window=30')
    expect(params(href).query).toMatchObject({ window: '30', exclude_unknown: 'true' })
    // Saved links without any filter mean the same list.
    expect(params('/vehicles/pickerl-due').query).toMatchObject({ window: '30' })
  })

  it('WHEN the Pickerl list has contact filters and a search THEN the API gets them all and nothing is unsupported', () => {
    const href = '/vehicles/pickerl-due?filter_window=ALL&filter_contacted=older_than&filter_contactedDays=20&filter_followUp=due&filter_phoneConsent=yes&search=golf'
    expect(params(href).query).toMatchObject({ contacted: 'older_than', contactedDays: '20', followUp: 'due', phoneConsent: 'yes', search: 'golf' })
    expect(params(href).query).not.toHaveProperty('window')
    expect(resolveWidgetRequest(href)?.unsupportedFilters).toEqual([])
  })

  it('WHEN the warranty list shows expired, done cases of all sites THEN the widget asks for the same', () => {
    expect(params('/vehicles/gewaehrleistung-due?days=expired&stand=DONE&siteId=ALL')).toEqual({
      path: '/api/vehicle-stock/gewaehrleistung-due',
      query: { expiredWithinDays: '30', followUpStand: 'DONE', siteId: 'ALL' },
    })
  })

  it('WHEN the warranty list is searched by phone number THEN the widget matches it as the list does', () => {
    const row = (id: string, phone: string) => ({
      sale_number: `VK-${id}`,
      id,
      vehicle: { id, plate: `W-${id}`, make: 'VW', model: 'Golf', year: 2024, vin: null },
      customer: { company_name: null, first_name: 'Anna', last_name: 'Huber', phone },
      gewaehrleistung_ends_on: '2027-01-31',
    })
    const rows = [row('a', '+43 660 1234567'), row('b', '+43 660 7654321')]
    const request = resolveWidgetRequest('/vehicles/gewaehrleistung-due?search=0660%20123')
    expect(filterWidgetRows(rows, request)).toEqual([rows[0]])
  })

  it('WHEN the credit note list is filtered THEN the widget reads the cursor page and the count of that filter', async () => {
    const request = resolveWidgetRequest('/finance/credit-notes?filter_status=DRAFT&search=GS')
    expect(request?.scoped).toBe(true)
    vi.mocked(fetchCursorPageWithCount).mockResolvedValue({ rows: [], count: 7 })
    await expect(fetchWidgetRows(request!.apiUrl, 'credit-notes')).resolves.toEqual({ rows: [], total: 7 })
    expect(vi.mocked(fetchCursorPageWithCount).mock.calls[0].slice(0, 2)).toEqual([
      '/api/credit-notes?pagination=cursor&limit=25&status=DRAFT&search=GS',
      '/api/credit-notes/capped-count?status=DRAFT&search=GS',
    ])
  })

  it('WHEN the estimates list is filtered THEN page and count take the same filters', async () => {
    const request = resolveWidgetRequest('/workshop/estimates?status=SENT,APPROVED&sentFrom=2026-01-01&sentTo=2026-01-31&deviating=1')
    vi.mocked(fetchCursorPageWithCount).mockResolvedValue({ rows: [], count: 3 })
    await fetchWidgetRows(request!.apiUrl, 'estimates')
    const [listUrl, countUrl] = vi.mocked(fetchCursorPageWithCount).mock.calls[0]
    const filters = { status: 'SENT,APPROVED', sentFrom: '2026-01-01', sentTo: '2026-01-31', deviating: 'true' }
    expect(Object.fromEntries(new URL(listUrl, 'http://localhost').searchParams)).toMatchObject(filters)
    expect(Object.fromEntries(new URL(countUrl, 'http://localhost').searchParams)).toEqual(filters)
  })

  it('WHEN estimate statuses are chosen THEN the suggested name says so', () => {
    const labels = describeWidgetFilters(dashboardWidgetSourcesByKey.estimates, '/workshop/estimates?status=SENT,DECLINED', i18n.getFixedT('de', 'common'))
    expect(labels).toHaveLength(1)
    expect(labels[0]).not.toContain('SENT')
  })

  const transfer = (id: string, status: string, fromSiteId = 'site-a') => ({ id, status, fromSiteId, toSiteId: 'site-b', transferNumber: id, lines: [] })
  const transfers = [transfer('T1', 'REQUESTED'), transfer('T2', 'SHIPPED'), transfer('T3', 'COMPLETED'), transfer('T4', 'REQUESTED', 'site-c')]

  it.each([
    ['no filter (open ones only)', '/stock-transfers', ['T1', 'T2', 'T4']],
    ['all statuses', '/stock-transfers?filter_status=ALL', ['T1', 'T2', 'T3', 'T4']],
    ['one status', '/stock-transfers?filter_status=COMPLETED', ['T3']],
    ['to do at the active site', '/stock-transfers?filter_todo=1', ['T1']],
    ['a search', '/stock-transfers?search=t2', ['T2']],
  ])('WHEN the transfer list has %s THEN the widget shows the same rows', (_name, href, ids) => {
    const rows = filterWidgetRows(transfers, resolveWidgetRequest(href), { activeSiteId: 'site-a' })
    expect((rows as Array<{ id: string }>).map((row) => row.id)).toEqual(ids)
  })
})
