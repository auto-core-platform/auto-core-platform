import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/** AUT-2196: audit rows name the record and link to it; record pages offer "Änderungsverlauf" with audit.read. */
const CUSTOMER_ID = 'cust-audit-001'
const GONE_ID = 'cust-audit-gone'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const entry = (overrides: Record<string, unknown>) => ({
  tenantId: 'tenant-1',
  action: 'UPDATE',
  actorUserId: 'user-anna',
  actorEmail: 'anna@example.test',
  actorRole: 'ADMIN',
  actorType: 'USER',
  requestId: 'req-1',
  source: 'API',
  ipAddress: null,
  userAgent: null,
  before: null,
  diff: null,
  changedFields: ['phone'],
  redactedFields: [],
  occurredAt: '2026-11-20T12:00:00.000Z',
  ...overrides,
})

const auditRows = [
  entry({ id: 'a1', entityType: 'Customer', entityId: CUSTOMER_ID, after: { first_name: 'Anna', last_name: 'Huber' } }),
  entry({ id: 'a2', entityType: 'Customer', entityId: GONE_ID, action: 'DELETE', before: { first_name: 'Karl', last_name: 'Gelöscht' }, after: null }),
]

async function installApi(page: Page, role: 'ADMIN' | 'ACCOUNTING', auditRequests: URL[] = []) {
  await page.addInitScript((r) => window.localStorage.setItem('e2e-active-role', r), role)
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views', `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`, `/api/customers/${CUSTOMER_ID}/notes`, '/api/finance/receivables/summary']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill(json(createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Anna', last_name: 'Huber' }))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
    route.fulfill(json({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })),
  )
  await page.route(/\/api\/audit-logs(\?.*)?$/, (route) => {
    const url = new URL(route.request().url())
    auditRequests.push(url)
    const id = url.searchParams.get('entityId')
    const data = id ? auditRows.filter((row) => row.entityId === id) : auditRows
    return route.fulfill(json({ data, meta: { total: data.length, page: 1, limit: 20, totalPages: 1 } }))
  })
  await page.route(/\/api\/tenant-members(\?.*)?$/, (route) => route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json({ timezone: 'Europe/Vienna', slotMinutes: 60, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: [] })))
}

for (const width of [375, 1280] as const) {
  test.describe(`Record change history at ${width}px (AUT-2196)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN the customer page opens "Änderungsverlauf" THEN the filtered entry names the customer and links back', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const auditRequests: URL[] = []
      await installApi(page, 'ADMIN', auditRequests)
      await page.goto(`/customers/${CUSTOMER_ID}`)

      const historyLink = page.getByTestId('audit-history-link')
      await expect(historyLink).toContainText(deCommon.actions.auditHistory)
      await expect(historyLink).toBeVisible()
      expect((await historyLink.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`audit-history-customer-action-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await historyLink.click()
      await expect(page).toHaveURL(/\/settings\/audit-logs\?.*auditEntityId=cust-audit-001/)
      const objectLink = page.getByTestId('audit-entity-cell').getByRole('link', { name: 'Anna Huber' })
      await expect(objectLink).toBeVisible()
      await expect.poll(() => auditRequests.at(-1)?.searchParams.get('entityId')).toBe(CUSTOMER_ID)
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-history-filtered-log-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await objectLink.click()
      await expect(page).toHaveURL(new RegExp(`/customers/${CUSTOMER_ID}$`))
      await expect(page.getByTestId('audit-history-link')).toBeVisible()
      expect(errors).toEqual([])
    })

    test('WHEN a record was deleted THEN the log names it without a link', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await installApi(page, 'ADMIN')
      await page.goto('/settings/audit-logs')

      await expect(page.getByTestId('audit-entity-cell').getByRole('link', { name: 'Anna Huber' })).toBeVisible()
      const deleted = page.getByTestId('audit-entity-cell').filter({ hasText: 'Karl Gelöscht' })
      await expect(deleted).toBeVisible()
      await expect(deleted).toContainText('gelöscht')
      await expect(deleted.getByRole('link')).toHaveCount(0)
      await testInfo.attach(`audit-history-deleted-no-link-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test('WHEN a role without audit.read opens the customer THEN there is no "Änderungsverlauf"', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await installApi(page, 'ACCOUNTING')
      await page.goto(`/customers/${CUSTOMER_ID}`)

      await expect(page.getByRole('heading', { name: /Anna Huber/ }).first()).toBeVisible()
      await expect(page.getByTestId('audit-history-link')).toHaveCount(0)
      await testInfo.attach(`audit-history-accounting-hidden-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}
