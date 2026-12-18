import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem } from './utils/mock-factories'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

const CUSTOMER_ID = 'cust-legacy-001'
const DOC_ID = '8b1f3a52-0c53-4a35-9a2e-111111111111'
const legacy = deCommon.legacyHistory

const summary = {
  id: DOC_ID,
  doc_type: 'INVOICE',
  origin: 'PRIOR_SYSTEM',
  doc_no: 'OLD-001',
  doc_date: '2019-09-30',
  order_no: null,
  customer_id: CUSTOMER_ID,
  vehicle_id: null,
  vin_snapshot: null,
  mileage: 10000,
  currency: 'EUR',
  net_total: '100.00',
  vat_total: '20.00',
  gross_total: '120.00',
  detail_level: 'LINES',
  summary_text: null,
  has_pdf: false,
  legal_hold: false,
}

const detail = {
  ...summary,
  bill_to_customer_id: null,
  source_system: 'synthetic',
  payload_sha256: 'a'.repeat(64),
  file_sha256: null,
  retain_until: '2026-12-31',
  vat_breakdown: [],
  jobs: [
    {
      job_no: 'J1',
      job_text: 'Annual service',
      cost_bearer: 'WARRANTY',
      lines: [
        {
          line_no: 1,
          line_type: 'LABOR',
          code: 'OP1',
          description: 'Service labor',
          quantity: '1.000',
          unit: 'h',
          unit_price: '100.00',
          discount_pct: '0.00',
          net: '100.00',
          vat_rate: '20.00',
          vat: '20.00',
          gross: '120.00',
          vat_note: null,
          cost_bearer: 'WARRANTY',
          cost_bearer_label: 'WARRANTY',
        },
      ],
    },
  ],
}

async function mockCustomer(page: Page, docs: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }),
      ),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/legacy-documents'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: docs, next_cursor: null }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/legacy-documents/${DOC_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(detail) }),
  )
}

/** The history tab panel sits below the fold on a phone, so capture the element, not the viewport. */
function historyPanel(page: Page) {
  return page.locator('[role="tabpanel"][data-state="active"]')
}

async function shot(target: Page | Locator, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await target.screenshot(), contentType: 'image/png' })
}

test.describe('AUT-629: legacy history tab', () => {
  test('lists legacy documents read-only without a banner sentence (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCustomer(page, [summary])
    await page.goto(`/customers/${CUSTOMER_ID}?tab=history`)

    // AUT-2437: the tab carries no explanatory sentence; the rows are the content.
    await expect(page.getByText(legacy.banner)).toHaveCount(0)
    const row = page.getByRole('button', { name: legacy.openAria.replace('{{number}}', 'OLD-001') })
    await expect(row).toBeVisible()
    await expect(page.getByText(legacy.priorSystem, { exact: true })).toBeVisible()
    expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await shot(historyPanel(page), testInfo, 'legacy-history-list-de-375')
  })

  test('WHEN a customer has no prior-system history THEN the tab is missing (AUT-2676)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCustomer(page, [])
    await page.goto(`/customers/${CUSTOMER_ID}?tab=history`)

    await expect(page.getByRole('tab', { name: deCustomers.consent.tab })).toBeVisible()
    await expect(page.getByRole('tab', { name: legacy.tab })).toHaveCount(0)
    await expect(page.getByText(legacy.empty)).toHaveCount(0)
    const tabs = page.getByRole('tablist')
    await tabs.scrollIntoViewIfNeeded()
    // At 375px the tab list scrolls sideways: show its end, where the last tab is the consent tab.
    await tabs.evaluate((el) => { el.scrollLeft = el.scrollWidth })
    await expect(page.getByRole('tab', { name: deCustomers.consent.tab })).toBeInViewport()
    await shot(tabs, testInfo, 'legacy-history-tab-hidden-without-data-de-375')
  })

  test('shows an error state when loading fails', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCustomer(page, [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/legacy-documents'), (route) =>
      route.fulfill({ status: 500, contentType: 'application/json', body: '{}' }),
    )
    await page.goto(`/customers/${CUSTOMER_ID}?tab=history`)

    await expect(page.getByRole('alert').filter({ hasText: legacy.loadError })).toBeVisible()
    await shot(historyPanel(page), testInfo, 'legacy-history-error-de-375')
  })

  test('the correction prefills a new ACP document with the legacy number', async ({ page }, testInfo) => {
    await mockCustomer(page, [summary])
    await test.step('the correction prefills a new ACP document with the legacy number (desktop)', async () => {
      await page.goto(`/customers/${CUSTOMER_ID}?tab=history`)
      await page.getByRole('button', { name: legacy.openAria.replace('{{number}}', 'OLD-001') }).click()
      await page.getByRole('dialog').getByRole('button', { name: legacy.correction }).click()

      await expect(page).toHaveURL(/\/sales-orders\/new\?.*legacyDocNo=OLD-001/)
      await expect(page.locator(`input[value="${legacy.correctionNote.replace('{{number}}', 'OLD-001')}"]`)).toBeVisible()
      await shot(page, testInfo, 'legacy-history-correction-prefill-de-desktop')
    })

    await test.step('375px: the read-only detail is grouped by job and offers only the correction action', async () => {
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto(`/customers/${CUSTOMER_ID}?tab=history`)
      await page.getByRole('button', { name: legacy.openAria.replace('{{number}}', 'OLD-001') }).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(legacy.job.replace('{{number}}', 'J1'))).toBeVisible()
      await expect(dialog.getByText('Annual service')).toBeVisible()
      await expect(dialog.getByText('Service labor')).toBeVisible()
      await expect(dialog.getByText(/· 1 h/)).toBeVisible()
      await expect(dialog.getByText(/1\.000/)).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: legacy.correction })).toBeVisible()
      await expect(dialog.getByRole('button', { name: /stornieren|gutschrift|bearbeiten|drucken/i })).toHaveCount(0)
      await shot(page, testInfo, 'legacy-history-detail-de-375')
    })
  })

  test('lists the history on the vehicle detail tab (375px)', async ({ page }, testInfo) => {
    const VEHICLE_ID = 'veh-legacy-001'
    await page.setViewportSize({ width: 375, height: 812 })
    const vehicle = {
      ...createMockVehicleListItem({ id: VEHICLE_ID, make: 'Testmarke', model: 'Modell', plate: 'W-629QA' }),
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
    }
    for (const [path, body] of [
      [`/api/vehicles/${VEHICLE_ID}`, vehicle],
      [`/api/vehicles/${VEHICLE_ID}/parties`, { data: [], suggested_bill_to: null }],
      [`/api/vehicles/${VEHICLE_ID}/inspection-records`, []],
      [`/api/vehicles/${VEHICLE_ID}/pickerl-open-order`, null],
      ['/api/inspection-source-connections', { data: [] }],
      [
        '/api/legacy-documents',
        { data: [{ ...summary, customer_id: null, vehicle_id: VEHICLE_ID }], next_cursor: null },
      ],
    ] as const) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) }),
      )
    }
    await page.goto(`/vehicles/${VEHICLE_ID}`)
    await page.getByRole('tab', { name: deCommon.legacyHistory.tab }).click()
    await expect(historyPanel(page).getByText(legacy.banner)).toHaveCount(0)
    await expect(page.getByRole('button', { name: legacy.openAria.replace('{{number}}', 'OLD-001') })).toBeVisible()
    await expect(page.getByText(legacy.priorSystem, { exact: true })).toBeVisible()
    await shot(historyPanel(page), testInfo, 'legacy-history-vehicle-de-375')
  })
})
