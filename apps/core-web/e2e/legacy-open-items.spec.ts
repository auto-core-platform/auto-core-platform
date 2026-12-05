import { expect, test, type Page } from '@playwright/test'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'

const CUSTOMER_ID = 'cust-open-1'

const ITEMS = [
  {
    id: 'oi-1',
    customer_id: CUSTOMER_ID,
    customer_name: 'Muster GmbH',
    doc_type: 'INVOICE',
    doc_no: 'OLD-001',
    doc_date: '2026-09-30',
    due_date: '2026-10-14',
    currency: 'EUR',
    original_amount: '120.00',
    remaining_amount: '70.00',
    overdue: true,
  },
  {
    id: 'oi-2',
    customer_id: CUSTOMER_ID,
    customer_name: 'Muster GmbH',
    doc_type: 'CREDIT_MEMO',
    doc_no: 'OLD-C01',
    doc_date: '2026-09-30',
    due_date: null,
    currency: 'EUR',
    original_amount: '-12.00',
    remaining_amount: '-12.00',
    overdue: false,
  },
]

function list(items: typeof ITEMS) {
  const sum = items.reduce((total, item) => total + Number(item.remaining_amount), 0)
  return {
    as_of: '2026-11-01',
    items,
    totals: {
      remaining_amount: sum.toFixed(2),
      by_customer: items.length
        ? [{ customer_id: CUSTOMER_ID, customer_name: 'Muster GmbH', count: items.length, remaining_amount: sum.toFixed(2) }]
        : [],
    },
  }
}

async function mockOpenItems(page: Page, items = ITEMS, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items'), async (route) => {
    const overdueOnly = new URL(route.request().url()).searchParams.get('overdue') === 'true'
    await route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify(status === 200 ? list(overdueOnly ? items.filter((item) => item.overdue) : items) : {}),
    })
  })
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Legacy open items (AUT-630)', () => {
  test('lists the items, filters overdue and keeps the sum signed', async ({ page }, testInfo) => {
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.legacyOpenItems.title })).toBeVisible()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(2)
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('58,00')
    await expect(page.getByTestId('legacy-open-item-row').getByText(deFinance.legacyOpenItems.dueUnknown)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-list-de-1280')

    await page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }).click()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await expect(page.getByText('OLD-001').first()).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-overdue-filter-de-1280')
  })

  test('is usable at 375px with 44px targets and no horizontal scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-card')).toHaveCount(2)
    const scroll = await page.evaluate(() => ({
      width: document.body.scrollWidth,
      client: document.body.clientWidth,
    }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    for (const name of [deFinance.legacyOpenItems.overdueOnly, deFinance.legacyOpenItems.export]) {
      const box = await page.getByRole('button', { name }).boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    await attach(page, testInfo, 'legacy-open-items-list-de-375')
  })

  test('shows the empty and the error state', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOpenItems(page, [])
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByText(deFinance.legacyOpenItems.empty)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-empty-de-375')

    await page.unroute(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items'))
    await mockOpenItems(page, ITEMS, 500)
    await page.reload()
    await expect(page.getByText(deFinance.legacyOpenItems.loadFailed)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-error-de-375')
  })

  test('opens from Cmd+K', async ({ page }, testInfo) => {
    await mockOpenItems(page)
    await page.goto('/dashboard')
    await expect(page.locator('a[href="/finance/legacy-open-items"]')).toBeVisible()
    await page.keyboard.press('Control+k')
    const searchInput = page.getByPlaceholder(deNav.globalSearch.placeholder)
    await searchInput.fill(deNav.modules.legacyOpenItems)
    await page.getByRole('option', { name: new RegExp(deNav.modules.legacyOpenItems) }).click()
    await expect(page.getByRole('heading', { level: 1, name: deFinance.legacyOpenItems.title })).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-cmdk-de-1280')
  })

  test('shows the net open amount badge on the customer detail', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({
        json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (route) =>
      route.fulfill({
        json: { customer_id: CUSTOMER_ID, as_of: '2026-11-01', count: 2, overdue_count: 1, net_open_amount: '58.00', currency: 'EUR' },
      }),
    )
    await page.goto(`/customers/${CUSTOMER_ID}`)
    const badge = page.getByTestId('legacy-open-items-badge')
    await expect(badge).toContainText(deCustomers.detail.legacyOpenItems.split('{{')[0].trim())
    await expect(badge).toContainText('58,00')
    await attach(page, testInfo, 'legacy-open-items-customer-badge-de-1280')
  })
})
