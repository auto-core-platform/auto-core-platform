import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { createMockCustomer, createMockCustomerDetailResponse, createMockInvoiceCreditContext, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { expectNoPageScroll } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { openOrderMenu } from './utils/workshop-order-page'

test.beforeEach(async ({ page }) => { await mockNoLegacyDocuments(page) })

/** AUT-2196: audit rows name the record and link to it; record pages offer "Änderungsverlauf" with audit.read. */
const CUSTOMER_ID = 'cust-audit-001'
const GONE_ID = 'cust-audit-gone'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const entry = (overrides: Record<string, unknown>) => ({
  tenantId: 'tenant-1',
  action: 'UPDATE',
  actorUserId: 'user-anna',
  actorName: 'Anna Huber',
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
  entry({ id: 'a1', entityType: 'Customer', entityId: CUSTOMER_ID, entityDeleted: false, after: { first_name: 'Anna', last_name: 'Huber' } }),
  entry({ id: 'a2', entityType: 'Customer', entityId: GONE_ID, action: 'DELETE', entityDeleted: true, before: { first_name: 'Karl', last_name: 'Gelöscht' }, after: null }),
  // The server flags earlier rows of a deleted record too, whatever page or action filter they are on.
  entry({ id: 'a3', entityType: 'Customer', entityId: GONE_ID, action: 'UPDATE', entityDeleted: true, occurredAt: '2026-11-19T12:00:00.000Z', after: { first_name: 'Karl', last_name: 'Gelöscht' } }),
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
  await page.route(/\/api\/audit-logs\/integrity$/, (route) =>
    route.fulfill(json({ status: 'OK', checkedEntries: 2, checkedAt: new Date().toISOString(), firstBrokenIndex: null, retentionYears: 7 })),
  )
  await page.route(/\/api\/audit-logs\/entity-types$/, (route) => route.fulfill(json({ data: ['Customer'] })))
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
      await expect(page).toHaveURL(/\/settings\/audit-logs\?.*filter_entityId=cust-audit-001/)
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

    test('WHEN a record was deleted THEN all its rows name it without a link, also its UPDATE row', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await installApi(page, 'ADMIN')
      await page.goto('/settings/audit-logs')

      await expect(page.getByTestId('audit-entity-cell').getByRole('link', { name: 'Anna Huber' })).toBeVisible()
      const deleted = page.getByTestId('audit-entity-cell').filter({ hasText: 'Karl Gelöscht' })
      await expect(deleted).toHaveCount(2)
      await expect(deleted.getByRole('link')).toHaveCount(0)
      // Only the UPDATE row carries the marker; the DELETE row already shows the status badge.
      await expect(page.getByTestId('audit-entity-cell').filter({ hasText: '(gelöscht)' })).toHaveCount(1)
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

const VEHICLE_ID = 'veh-audit-001'
const INVOICE_ID = 'inv-audit-001'
const ORDER_ID = 'wo-audit-001'

const vehicleDetail = {
  ...createMockVehicleListItem({ id: VEHICLE_ID, year: 2020, make: 'Peugeot', model: '3008', plate: 'W-2196' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Andrea', last_name: 'Steiner' }),
  sales: [],
}

const invoiceDetail = {
  id: INVOICE_ID,
  status: 'FINALIZED',
  invoice_number: 'RE-2026-2196',
  date: '2026-09-21T00:00:00.000Z',
  due_date: '2026-10-05T00:00:00.000Z',
  total_net: '100.00',
  total_tax: '20.00',
  total_gross: '120.00',
  tax_mode: 'STANDARD',
  workshop_order_id: null,
  customer: { id: 'cust-inv', type: 'PRIVATE', first_name: 'Jane', last_name: 'Doe', company_name: null, email: 'jane@example.com', phone: null },
  items: [],
}

const workshopOrder = {
  ...createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-2196',
    status: 'INTAKE',
    customer: createMockCustomer({ id: 'cust-wo', first_name: 'Max', last_name: 'Muster' }),
  }),
  customer_id: 'cust-wo',
}

async function mockGet(page: Page, path: string | RegExp, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill(json(body))
  })
}

const recordPages = [
  {
    key: 'vehicle',
    path: `/vehicles/${VEHICLE_ID}`,
    href: `/settings/audit-logs?filter_entityType=Vehicle&filter_entityId=${VEHICLE_ID}`,
    mock: async (page: Page) => {
      await mockGet(page, `/api/vehicles/${VEHICLE_ID}`, vehicleDetail)
      await mockGet(page, `/api/vehicles/${VEHICLE_ID}/parties`, { data: [], suggested_bill_to: null })
      await mockGet(page, `/api/vehicles/${VEHICLE_ID}/inspection-records`, [])
      await mockGet(page, `/api/vehicles/${VEHICLE_ID}/pickerl-open-order`, null)
      await mockGet(page, '/api/inspection-source-connections', { data: [] })
      await mockGet(page, `/api/vehicles/${VEHICLE_ID}/notices`, { data: [] })
      await mockGet(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
    },
  },
  {
    key: 'invoice',
    path: `/sales/invoices/${INVOICE_ID}`,
    href: `/settings/audit-logs?filter_entityType=Invoice&filter_entityId=${INVOICE_ID}`,
    mock: async (page: Page) => {
      await mockGet(page, `/api/sales/invoices/${INVOICE_ID}`, invoiceDetail)
    },
  },
  {
    key: 'workshop-order',
    path: `/workshop/orders/${ORDER_ID}`,
    href: `/settings/audit-logs?filter_entityType=WorkshopOrder&filter_entityId=${ORDER_ID}`,
    mock: async (page: Page) => {
      await mockGet(page, `/api/workshop/orders/${ORDER_ID}`, workshopOrder)
      await mockGet(page, `/api/workshop/orders/${ORDER_ID}/estimates`, { data: [] })
      await mockGet(page, `/api/workshop/orders/${ORDER_ID}/communications`, { data: [] })
      await mockGet(page, '/api/workshop/resources', { mechanics: [], bays: [] })
      await mockGet(page, /\/api\/tyre-sets\/by-(vehicle|customer)\/.*/, [])
    },
  },
]

/** "Änderungsverlauf" of a record page; the work order and, below sm (AUT-2492), the vehicle keep it in their "..." menu. */
async function historyAction(page: Page, record: string, width: number) {
  if (record === 'invoice') return new RecordPagePOM(page).step('invoice.auditHistory')
  if (record === 'workshop-order') return (await openOrderMenu(page)).getByRole('menuitem', { name: deCommon.actions.auditHistory })
  if (record !== 'vehicle' || width !== 375) return page.getByTestId('audit-history-link')
  await page.getByRole('button', { name: deVehicles.detail.moreActions }).click()
  return page.getByTestId('audit-history-menu-link')
}

for (const width of [375, 1280] as const) {
  test.describe(`Change history action on record pages at ${width}px (AUT-2196)`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const record of recordPages) {
      test(`WHEN an admin opens the ${record.key} page THEN "Änderungsverlauf" is a 44px target that leads to the filtered log`, async ({ page }, testInfo) => {
        await installApi(page, 'ADMIN')
        await record.mock(page)
        await page.goto(record.path)

        const link = await historyAction(page, record.key, width)
        await expect(link).toBeVisible()
        await expect(link).toContainText(deCommon.actions.auditHistory)
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
        await link.scrollIntoViewIfNeeded()
        await testInfo.attach(`audit-history-${record.key}-action-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        if (record.key === 'workshop-order' || record.key === 'invoice') {
          await link.click()
          await expect.poll(() => page.url()).toContain(record.href)
        } else {
          await expect(link).toHaveAttribute('href', record.href)
        }
      })
    }

    test('AUT-2279: WHEN an admin follows "Änderungsverlauf" on the invoice page THEN the log opens filtered to this invoice', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const auditRequests: URL[] = []
      const invoice = recordPages.find((record) => record.key === 'invoice')!
      await installApi(page, 'ADMIN', auditRequests)
      await invoice.mock(page)
      await mockGet(page, `/api/invoices/${INVOICE_ID}/settlement`, {
        invoiceId: INVOICE_ID,
        invoiceStatus: 'ISSUED',
        rksvMode: 'REQUIRED_EXTERNAL_KASSE',
        outstanding: '120.00',
        payment: null,
      })
      await mockGet(page, `/api/invoices/${INVOICE_ID}/credit-notes`, createMockInvoiceCreditContext())
      await page.goto(invoice.path)

      await new RecordPagePOM(page).run('invoice.auditHistory')

      await expect(page).toHaveURL(/\/settings\/audit-logs/)
      await expect.poll(() => auditRequests.some((url) => url.searchParams.get('entityType') === 'Invoice' && url.searchParams.get('entityId') === INVOICE_ID)).toBe(true)
      await expect(page.getByTestId('audit-log-filters')).toBeVisible()
      await expectNoPageScroll(page)
      await testInfo.attach(`audit-history-invoice-filtered-log-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  })
}

/** AUT-4019: the history link must filter to exactly this record, visibly, removably and across reload and Back. */
const historyPages = [
  { key: 'customer', path: `/customers/${CUSTOMER_ID}`, entityType: 'Customer', id: CUSTOMER_ID, mock: async () => {} },
  { ...recordPages.find((record) => record.key === 'vehicle')!, entityType: 'Vehicle', id: VEHICLE_ID },
  { ...recordPages.find((record) => record.key === 'invoice')!, entityType: 'Invoice', id: INVOICE_ID },
  { ...recordPages.find((record) => record.key === 'workshop-order')!, entityType: 'WorkshopOrder', id: ORDER_ID },
]

const requestedRecord = (url: URL | undefined) => [url?.searchParams.get('entityType'), url?.searchParams.get('entityId')]

for (const width of [375, 1280] as const) {
  test.describe(`Change history filters to the opened record at ${width}px (AUT-4019)`, () => {
    test.use({ viewport: { width, height: 900 } })

    for (const record of historyPages) {
      test(`WHEN an admin follows "Änderungsverlauf" on the ${record.key} page THEN only this record is requested, also after reload, removal and Back`, async ({ page }, testInfo) => {
        const auditRequests: URL[] = []
        await installApi(page, 'ADMIN', auditRequests)
        await record.mock(page)
        if (record.key === 'invoice') {
          await mockGet(page, `/api/invoices/${INVOICE_ID}/settlement`, {
            invoiceId: INVOICE_ID,
            invoiceStatus: 'ISSUED',
            rksvMode: 'REQUIRED_EXTERNAL_KASSE',
            outstanding: '120.00',
            payment: null,
          })
          await mockGet(page, `/api/invoices/${INVOICE_ID}/credit-notes`, createMockInvoiceCreditContext())
        }
        await page.goto(record.path)
        await (await historyAction(page, record.key, width)).click()

        const expected = [record.entityType, record.id]
        const entityId = page.getByRole('searchbox', { name: deSettings.auditLogs.filters.entityId })
        const reset = page.getByRole('button', { name: deCommon.dataTable.reset, exact: true })
        const filtered = async () => {
          await expect(entityId).toHaveValue(record.id)
          await expect(page.getByRole('combobox', { name: deSettings.auditLogs.filters.entityType })).toHaveText(
            deSettings.auditLogs.entityTypes[record.entityType as keyof typeof deSettings.auditLogs.entityTypes],
          )
          await expect(reset).toBeVisible()
        }
        await filtered()
        // From here on only the log page: the record pages leave some side panels unmocked.
        const errors = trackErrors(page)
        await expect.poll(() => auditRequests.length).toBeGreaterThan(0)
        // Never the whole workshop's log, not even as a first request.
        for (const url of auditRequests) expect(requestedRecord(url)).toEqual(expected)

        auditRequests.length = 0
        await page.reload()
        await filtered()
        await expect.poll(() => auditRequests.length).toBeGreaterThan(0)
        for (const url of auditRequests) expect(requestedRecord(url)).toEqual(expected)
        await expectNoPageScroll(page)
        await testInfo.attach(`audit-record-filter-${record.key}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

        await reset.click()
        await expect(entityId).toHaveValue('')
        await expect(reset).toHaveCount(0)
        await expect(page).not.toHaveURL(/filter_entity/)
        await expect.poll(() => requestedRecord(auditRequests.at(-1))).toEqual([null, null])
        await testInfo.attach(`audit-record-filter-removed-${record.key}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

        await page.goBack()
        await expect(page).toHaveURL(new RegExp(`filter_entityId=${record.id}`))
        await filtered()
        await testInfo.attach(`audit-record-filter-back-${record.key}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })
    }

    test('WHEN the filtered log fails to load THEN the filter stays visible and the retry asks for the same record', async ({ page }, testInfo) => {
      const auditRequests: URL[] = []
      await installApi(page, 'ADMIN')
      await page.route(/\/api\/audit-logs(\?.*)?$/, (route) => {
        auditRequests.push(new URL(route.request().url()))
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
      })
      await page.goto(`/settings/audit-logs?filter_entityType=Customer&filter_entityId=${CUSTOMER_ID}`)

      const retry = page.getByRole('alert').getByRole('button', { name: deCommon.dataTable.loading.retry })
      await expect(retry).toBeVisible({ timeout: 20_000 })
      await expect(page.getByRole('searchbox', { name: deSettings.auditLogs.filters.entityId })).toHaveValue(CUSTOMER_ID)
      await testInfo.attach(`audit-record-filter-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      auditRequests.length = 0
      await retry.click()
      await expect.poll(() => auditRequests.length).toBeGreaterThan(0)
      for (const url of auditRequests) expect(requestedRecord(url)).toEqual(['Customer', CUSTOMER_ID])
    })
  })
}
