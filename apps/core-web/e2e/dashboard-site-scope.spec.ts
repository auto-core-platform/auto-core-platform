import { expect, test, type Page } from '@playwright/test'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList, mockScopeContextHandshake } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-2866: cards that do not follow the active site say "Alle Standorte" once the tenant has two sites. API mocked. */

const SITES = [
  { id: 'e2e-site-id', code: 'W', name: 'Wien', legalEntityId: 'le-1' },
  { id: 'site-graz', code: 'G', name: 'Graz', legalEntityId: 'le-1' },
]

const widget = (id: string, name: string, sourceKey: string, href: string) => ({
  id,
  name,
  sourceKey,
  sourceLabel: name,
  href,
  displayType: 'metric',
  createdAt: `2026-10-01T00:00:0${id}.000Z`,
})

const WIDGETS = [
  widget('1', 'Überfällige Rechnungen', 'invoices', '/sales/invoices?filter_status=OVERDUE'),
  widget('2', 'Eingangsrechnungen', 'purchase-bills', '/purchase-bills'),
  widget('3', 'Aufträge', 'workshop-orders', '/workshop/orders?filter_status=open'),
]

const invoice = (index: number) => ({
  id: `inv-${index}`,
  invoice_number: `RE-${index}`,
  status: 'ISSUED',
  outstanding_amount: '120.00',
  total_gross: '120.00',
  date: '2026-09-01T00:00:00.000Z',
  due_date: '2026-09-15T00:00:00.000Z',
  customer: { id: 'c1', type: 'PRIVATE', first_name: 'Anna', last_name: 'Muster' },
})
const INVOICES = [1, 2, 3].map(invoice)

const orders = (count: number) =>
  Array.from({ length: count }, (_, index) => createMockWorkshopOrder({ id: `o${index}`, order_number: `WA-${index}`, status: 'SCHEDULED' }))
const ORDERS_BY_SITE: Record<string, ReturnType<typeof orders>> = { 'e2e-site-id': orders(5), 'site-graz': orders(1) }

const BILL = { id: 'pb-1', vendor_invoice_number: 'ER-1', status: 'OPEN', total_amount: '80.00', vendor: { id: 'v1', name: 'Teile Huber' } }

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockDashboard(page: Page, { sites = SITES, directoryStatus = 200 } = {}) {
  let activeSiteId = SITES[0].id
  const mock = (path: string, body: unknown, status = 200) =>
    page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body, status)))
  await mockScopeContextHandshake(page)
  await mock('/api/me/sites', sites)
  await mock('/api/sites', sites, directoryStatus)
  await mock('/api/saved-views', [])
  await mock('/api/dashboard-widgets', { data: WIDGETS, defaultsOffered: true })
  await mock('/api/hr/leave/pending', [{ id: 'leave-1' }, { id: 'leave-2' }])
  await mock('/api/hr/leave/notices', [])
  await mock('/api/vehicles/pickerl-due', { data: [], meta: { total: 4 } })
  await mock('/api/vehicle-stock/reports/stock-age', { data: [], summary: { over_90_count: 0, over_90_cost_basis: '0.00' }, meta: { total: 0 } })
  await mock('/api/reports/workshop-kpi-targets', null)
  await mock('/api/reports/workshop-kpis', null)
  await mock('/api/purchase-invoices', { data: [BILL], meta: { total: 45 } })
  await mockCursorList(page, { path: '/api/vehicle-stock/gewaehrleistung-due', rows: [] })
  await mockCursorList(page, { path: '/api/sales/invoices', rows: INVOICES })
  await mockCursorList(page, { path: '/api/workshop/orders', rows: ORDERS_BY_SITE['e2e-site-id'].concat(), filterRows: () => ORDERS_BY_SITE[activeSiteId] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
    activeSiteId = (route.request().postDataJSON() as { siteId: string }).siteId
    await page.evaluate((id) => window.localStorage.setItem('e2e-active-site-id', id), activeSiteId)
    await route.fulfill(json({ activeSiteId }))
  })
}

/** The dashboard card with this title, widget or KPI card. */
const card = (page: Page, title: string | RegExp) =>
  page.locator('[data-slot="card"], div.rounded-xl').filter({ has: page.getByText(title, { exact: typeof title === 'string' }) }).last()

const note = (page: Page, title: string | RegExp) => card(page, title).getByTestId('site-scope-note')

const fullPage = async (page: Page) => ({ body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

test('WHEN a tenant with two sites switches from Wien to Graz THEN tenant-wide cards keep "Alle Standorte" and only the site cards change', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await mockDashboard(page)
  await page.goto('/dashboard')

  await expect(card(page, 'Aufträge')).toContainText('5')
  for (const title of ['Überfällige Rechnungen', 'Eingangsrechnungen', /Pickerl.*30 Tagen/, 'Urlaubsanträge']) {
    await expect(note(page, title)).toHaveText('Alle Standorte')
  }
  for (const title of ['Aufträge', /Gewährleistung endet in 30 Tagen/]) {
    await expect(card(page, title)).toBeVisible()
    await expect(note(page, title)).toHaveCount(0)
  }
  await expect(card(page, 'Überfällige Rechnungen')).toContainText('3')
  await testInfo.attach('dashboard-site-scope-wien-de-1280', await fullPage(page))

  await page.getByRole('button', { name: /Wien/ }).first().click()
  await page.getByRole('menuitemradio', { name: /Graz/ }).click()

  await expect(card(page, 'Aufträge')).toContainText('1')
  await expect(card(page, 'Überfällige Rechnungen')).toContainText('3')
  await expect(note(page, 'Überfällige Rechnungen')).toHaveText('Alle Standorte')
  await expect(note(page, 'Aufträge')).toHaveCount(0)
  await testInfo.attach('dashboard-site-scope-graz-de-1280', await fullPage(page))
})

for (const [language, label, title] of [['de', 'Alle Standorte', 'Überfällige Rechnungen'], ['en', 'All sites', 'Überfällige Rechnungen']] as const) {
  test(`WHEN the dashboard is read on 390px (${language}) THEN the note shows without horizontal overflow`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(([key, value]) => window.localStorage.setItem(key, value), [UI_LANGUAGE_STORAGE_KEY, language])
    await mockDashboard(page)
    await page.goto('/dashboard')

    await expect(note(page, title)).toHaveText(label)
    await expectNoPageScroll(page)
    await testInfo.attach(`dashboard-site-scope-${language}-390`, await fullPage(page))
  })
}

test('WHEN the tenant has one site THEN no card carries a note', async ({ page }, testInfo) => {
  await mockDashboard(page, { sites: SITES.slice(0, 1) })
  await page.goto('/dashboard')

  await expect(card(page, 'Überfällige Rechnungen')).toContainText('3')
  await expect(card(page, 'Eingangsrechnungen')).toContainText('45')
  await expect(page.getByTestId('site-scope-note')).toHaveCount(0)
  await testInfo.attach('dashboard-site-scope-single-site-de-1280', await fullPage(page))
})

test('WHEN the site list fails to load THEN the cards show their numbers and claim no scope', async ({ page }, testInfo) => {
  await mockDashboard(page, { directoryStatus: 500 })
  const failed = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/sites' && response.status() === 500)
  await page.goto('/dashboard')
  await failed

  await expect(card(page, 'Überfällige Rechnungen')).toContainText('3')
  await expect(page.getByTestId('site-scope-note')).toHaveCount(0)
  await testInfo.attach('dashboard-site-scope-load-error-de-1280', await fullPage(page))
})

for (const [name, title, path] of [
  ['invoices', 'Überfällige Rechnungen', /\/sales\/invoices\?filter_status=OVERDUE/],
  ['purchase-bills', 'Eingangsrechnungen', /\/purchase-bills/],
] as const) {
  test(`WHEN the ${name} card is opened THEN the target list says "Alle Standorte" too`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockDashboard(page)
    await page.goto('/dashboard')

    await card(page, title).getByRole('button', { name: title, exact: true }).click()

    await expect(page).toHaveURL(path)
    await expect(page.getByTestId('site-scope-note')).toHaveText('Alle Standorte')
    await expectNoPageScroll(page)
    await testInfo.attach(`dashboard-site-scope-list-${name}-de-390`, await fullPage(page))
  })
}
