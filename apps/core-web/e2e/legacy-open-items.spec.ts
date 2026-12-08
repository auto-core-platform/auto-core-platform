import { expect, test, type Page } from '@playwright/test'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'

const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_CUSTOMER_ID = '22222222-2222-4222-8222-222222222222'
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const NO_INSTALMENTS = {
  instalments: [] as { due_date: string; remaining_amount: string; overdue: boolean }[],
  overdue_instalment_count: 0,
  overdue_amount: '0.00',
}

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
    ...NO_INSTALMENTS,
    next_due_date: '2026-10-14',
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
    ...NO_INSTALMENTS,
    next_due_date: null,
    overdue: false,
  },
  {
    id: 'oi-3',
    customer_id: OTHER_CUSTOMER_ID,
    customer_name: 'Beta GmbH',
    doc_type: 'INVOICE',
    doc_no: 'OLD-002',
    doc_date: '2026-10-10',
    due_date: '2026-12-31',
    currency: 'EUR',
    original_amount: '30.00',
    remaining_amount: '30.00',
    ...NO_INSTALMENTS,
    next_due_date: '2026-12-31',
    overdue: false,
  },
]

/** The list API: filters apply to rows and totals, the customer options always cover the whole snapshot. */
function list(all: typeof ITEMS, params: URLSearchParams, pageSize = 50) {
  const items = all.filter(
    (item) =>
      (params.get('overdue') !== 'true' || item.overdue) &&
      (!params.get('customerId') || item.customer_id === params.get('customerId')) &&
      (!params.get('search') ||
        item.doc_no.toLowerCase().startsWith(params.get('search')!.toLowerCase()) ||
        item.customer_name.toLowerCase().includes(params.get('search')!.toLowerCase())),
  )
  const sum = items.reduce((total, item) => total + Number(item.remaining_amount), 0)
  const pageNumber = Number(params.get('page') ?? 1)
  const customers = [...new Map(all.filter((item) => item.customer_id).map((item) => [item.customer_id, item.customer_name]))]
  return {
    as_of: '2026-11-01',
    items: items.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
    page: pageNumber,
    page_size: pageSize,
    total: items.length,
    totals: { remaining_amount: sum.toFixed(2), by_customer: [] },
    customers: customers.map(([customer_id, customer_name]) => ({ customer_id, customer_name })),
  }
}

async function mockOpenItems(page: Page, items = ITEMS, status = 200, pageSize = 50) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items'), async (route) => {
    const params = new URL(route.request().url()).searchParams
    // Like the backend (@IsUUID on customerId): a malformed id is a 400.
    const badCustomer = params.has('customerId') && !UUID_PATTERN.test(params.get('customerId') ?? '')
    const effectiveStatus = badCustomer ? 400 : status
    await route.fulfill({
      status: effectiveStatus,
      contentType: 'application/json',
      body: JSON.stringify(effectiveStatus === 200 ? list(items, params, pageSize) : {}),
    })
  })
}

// UI smoke has no backend: only page errors, console errors and the open-items API count.
function watchErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(message.text())
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/finance/legacy-open-items') && response.status() >= 400) {
      errors.push(`${response.status()} ${response.url()}`)
    }
  })
  return errors
}

async function attach(page: Page, testInfo: import('@playwright/test').TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Legacy open items (AUT-630)', () => {
  test('lists the items, filters overdue and keeps the sum signed', async ({ page }, testInfo) => {
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByRole('heading', { level: 1, name: deFinance.legacyOpenItems.title })).toBeVisible()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('88,00')
    await expect(page.getByTestId('legacy-open-item-row').getByText(deFinance.legacyOpenItems.dueUnknown)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-list-de-1280')

    await page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }).click()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await expect(page.getByText('OLD-001').first()).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-overdue-filter-de-1280')
  })

  test('shows no overdue badge on a past-due credit and keeps it out of the overdue filter', async ({ page }, testInfo) => {
    const credit = {
      ...ITEMS[1],
      id: 'oi-4',
      doc_no: 'GS-A-0101',
      due_date: '2026-10-15',
      original_amount: '-120.00',
      remaining_amount: '-120.00',
    }
    await mockOpenItems(page, [ITEMS[0], credit])
    await page.goto('/finance/legacy-open-items')
    const rows = page.getByTestId('legacy-open-item-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.filter({ hasText: 'OLD-001' }).getByText(deFinance.legacyOpenItems.overdue)).toBeVisible()
    await expect(rows.filter({ hasText: 'GS-A-0101' }).getByText(deFinance.legacyOpenItems.overdue)).toHaveCount(0)
    await attach(page, testInfo, 'legacy-open-items-credit-not-overdue-de-1280')

    await page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }).click()
    await expect(rows).toHaveCount(1)
    await expect(rows.getByText('OLD-001')).toBeVisible()
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('70,00')
    await attach(page, testInfo, 'legacy-open-items-credit-overdue-filter-de-1280')
  })

  test('shows the overdue instalment, the next rate and the expandable rates', async ({ page }, testInfo) => {
    const split = {
      ...ITEMS[0],
      id: 'oi-5',
      doc_no: 'RE-A-2001',
      due_date: '2026-12-15',
      next_due_date: '2026-12-15',
      original_amount: '900.00',
      remaining_amount: '600.00',
      instalments: [
        { due_date: '2026-11-15', remaining_amount: '300.00', overdue: true },
        { due_date: '2026-12-15', remaining_amount: '300.00', overdue: false },
      ],
      overdue_instalment_count: 1,
      overdue_amount: '300.00',
    }
    const problems: string[] = []
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      // Resource-load noise from the unmocked shell APIs is covered by the endpoint checks below.
      if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
    })
    page.on('response', (response) => {
      if (response.url().includes('/api/finance/legacy-open-items') && response.status() >= 400) {
        problems.push(`http ${response.status()}: ${response.url()}`)
      }
    })
    page.on('requestfailed', (request) => {
      if (request.url().includes('/api/finance/legacy-open-items')) problems.push(`failed: ${request.url()}`)
    })
    await mockOpenItems(page, [split, ITEMS[2]])
    await page.goto('/finance/legacy-open-items')
    await page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }).click()
    const row = page.getByTestId('legacy-open-item-row')
    await expect(row).toHaveCount(1)
    await expect(row.getByText(deFinance.legacyOpenItems.overdue, { exact: true }).first()).toBeVisible()
    await expect(row.getByTestId('legacy-open-item-overdue-part')).toContainText('1/2')
    await expect(row.getByTestId('legacy-open-item-overdue-part')).toContainText('300,00')
    await attach(page, testInfo, 'legacy-open-items-instalments-overdue-filter-de-1280')
    await row.getByRole('button', { name: 'Raten (2)' }).click()
    await expect(row.getByTestId('legacy-open-item-instalments')).toContainText('Rate 2')
    await attach(page, testInfo, 'legacy-open-items-instalments-expanded-de-1280')

    await page.setViewportSize({ width: 375, height: 812 })
    const card = page.getByTestId('legacy-open-item-card')
    await expect(card.getByTestId('legacy-open-item-overdue-part')).toBeVisible()
    const toggle = card.getByRole('button', { name: 'Raten (2)' })
    expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await toggle.click()
    await expect(card.getByTestId('legacy-open-item-instalments')).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-instalments-expanded-de-375')
    expect(problems).toEqual([])
  })

  test('filters by customer while the options keep listing every customer', async ({ page }, testInfo) => {
    const problems = watchErrors(page)
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    const filter = page.getByRole('combobox', { name: deFinance.legacyOpenItems.customerFilter })
    await filter.click()
    await page.keyboard.type('eta')
    await expect(page.getByRole('option', { name: 'Muster GmbH' })).toHaveCount(0)
    await attach(page, testInfo, 'legacy-open-items-customer-combobox-typed-de-1280')
    await page.getByRole('option', { name: 'Beta GmbH' }).click()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('30,00')
    await attach(page, testInfo, 'legacy-open-items-customer-filter-de-1280')

    await filter.click()
    await expect(page.getByRole('option', { name: 'Muster GmbH' })).toBeVisible()
    await page.getByRole('option', { name: deFinance.legacyOpenItems.allCustomers }).click()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    expect(problems).toEqual([])
  })

  test('finds an item by document number or customer name with one input, totals follow', async ({ page }, testInfo) => {
    const problems = watchErrors(page)
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    const search = page.getByRole('searchbox', { name: deFinance.legacyOpenItems.search })
    await search.fill('OLD-002')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('30,00')
    await attach(page, testInfo, 'legacy-open-items-search-docno-de-1280')

    await search.fill('must')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(2)
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('58,00')
    await attach(page, testInfo, 'legacy-open-items-search-customer-de-1280')

    await search.fill('nothing-matches')
    await expect(page.getByText(deFinance.legacyOpenItems.empty)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-search-empty-de-1280')
    expect(problems).toEqual([])
  })

  test('the CSV export carries the search', async ({ page }) => {
    await mockOpenItems(page)
    const exportRequest = page.waitForRequest(
      (request) => request.url().includes('/legacy-open-items/export') && request.url().includes('search=OLD-002'),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items/export'), (route) =>
      route.fulfill({ status: 200, contentType: 'text/csv', body: 'doc_no\nOLD-002\n' }),
    )
    await page.goto('/finance/legacy-open-items')
    await page.getByRole('searchbox', { name: deFinance.legacyOpenItems.search }).fill('OLD-002')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await page.getByRole('button', { name: deFinance.legacyOpenItems.export }).click()
    await exportRequest
  })

  test('keeps customer and overdue in the URL: reload, shared link, back and invalid id', async ({ page }, testInfo) => {
    const problems = watchErrors(page)
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    const filter = page.getByRole('combobox', { name: deFinance.legacyOpenItems.customerFilter })
    await filter.click()
    await page.getByRole('option', { name: 'Beta GmbH' }).click()
    await expect(page).toHaveURL(new RegExp(`customerId=${OTHER_CUSTOMER_ID}`))

    await page.reload()
    await expect(filter).toContainText('Beta GmbH')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await attach(page, testInfo, 'legacy-open-items-url-reload-de-1280')

    await page.goBack()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await expect(filter).toContainText(deFinance.legacyOpenItems.allCustomers)
    await attach(page, testInfo, 'legacy-open-items-url-back-de-1280')

    await page.goto(`/finance/legacy-open-items?customerId=${CUSTOMER_ID}&overdue=true`)
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await expect(page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly })).toHaveAttribute('aria-pressed', 'true')
    await attach(page, testInfo, 'legacy-open-items-url-shared-link-de-1280')

    await page.goto('/finance/legacy-open-items?customerId=foreign-id')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await expect(filter).toContainText(deFinance.legacyOpenItems.allCustomers)
    await expect(page).not.toHaveURL(/customerId/)
    await expect(page.getByText(deFinance.legacyOpenItems.loadFailed)).toBeHidden()
    await attach(page, testInfo, 'legacy-open-items-url-invalid-id-de-1280')

    await page.goto(`/finance/legacy-open-items?customerId=${'33333333-3333-4333-8333-333333333333'}`)
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await expect(page).not.toHaveURL(/customerId/)
    expect(problems).toEqual([])
  })

  test('keeps the page in the URL across reload and steps back from a page beyond the end', async ({ page }, testInfo) => {
    const problems = watchErrors(page)
    await mockOpenItems(page, ITEMS, 200, 2)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-items-page')).toContainText('1')
    await page.getByRole('button', { name: deFinance.legacyOpenItems.nextPage }).click()
    await expect(page).toHaveURL(/page=2/)
    await page.reload()
    await expect(page.getByTestId('legacy-open-items-page')).toHaveText(/2\D+2/)
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await attach(page, testInfo, 'legacy-open-items-url-page-2-reload-de-1280')

    await page.goto('/finance/legacy-open-items?page=9')
    await expect(page).toHaveURL(/page=2/)
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    expect(problems).toEqual([])
  })

  test('links the customer name to the customer and leaves rows without customer_id plain', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          referenceDate: '2026-12-05',
          totalOutstanding: '0.00',
          totalOverdue: '0.00',
          invoiceCount: 0,
          nonEurInvoiceCount: 0,
          buckets: [],
        }),
      }),
    )
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      )
    }
    // Customer detail side calls (lowest priority first, the specific mocks below win).
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/.+`)), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(/\/api\/tyre-sets\/by-customer\/.*/), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/activity`)), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({
        json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (route) =>
      route.fulfill({
        json: { customer_id: CUSTOMER_ID, as_of: '2026-11-01', currency: 'EUR', count: 1, overdue_count: 1, net_open_amount: '70.00' },
      }),
    )
    const orphan = { ...ITEMS[2], id: 'oi-5', customer_id: null, customer_name: 'Ohne Kunde' }
    await mockOpenItems(page, [...ITEMS, orphan] as typeof ITEMS)
    await page.goto('/finance/legacy-open-items')
    const rows = page.getByTestId('legacy-open-item-row')
    await expect(rows).toHaveCount(4)
    await expect(rows.filter({ hasText: 'OLD-001' }).getByRole('link', { name: 'Muster GmbH' })).toHaveAttribute(
      'href',
      `/customers/${CUSTOMER_ID}`,
    )
    await expect(rows.filter({ hasText: 'Ohne Kunde' }).getByRole('link')).toHaveCount(0)
    await expect(rows.filter({ hasText: 'Ohne Kunde' })).toContainText('Ohne Kunde')
    await attach(page, testInfo, 'legacy-open-items-customer-link-de-1280')

    await page.setViewportSize({ width: 375, height: 812 })
    const cards = page.getByTestId('legacy-open-item-card')
    const link = cards.filter({ hasText: 'OLD-001' }).getByRole('link', { name: 'Muster GmbH' })
    await expect(link).toHaveAttribute('href', `/customers/${CUSTOMER_ID}`)
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    const orphanCard = cards.filter({ hasText: 'Ohne Kunde' })
    await expect(orphanCard.getByRole('link')).toHaveCount(0)
    await orphanCard.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'legacy-open-items-customer-link-de-375')

    // Follow the link and come back: the overdue filter survives (URL state), no errors on the way.
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }).click()
    await expect(rows).toHaveCount(1)
    await rows.getByRole('link', { name: 'Muster GmbH' }).click()
    await expect(page).toHaveURL(new RegExp(`/customers/${CUSTOMER_ID}$`))
    await expect(page.getByTestId('legacy-open-items-badge')).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-customer-detail-de-1280')
    await page.goBack()
    await expect(page).toHaveURL(/overdue=true/)
    await expect(rows).toHaveCount(1)
    await expect(rows.getByText('OLD-001')).toBeVisible()
    await expect(page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly })).toHaveAttribute('aria-pressed', 'true')
    await attach(page, testInfo, 'legacy-open-items-back-keeps-filter-de-1280')
    expect(errors).toEqual([])
  })

  test('is usable at 375px with 44px targets and no horizontal scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-card')).toHaveCount(3)
    const scroll = await page.evaluate(() => ({
      width: document.body.scrollWidth,
      client: document.body.clientWidth,
    }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    for (const name of [deFinance.legacyOpenItems.overdueOnly, deFinance.legacyOpenItems.export, deFinance.legacyOpenItems.customerFilter]) {
      const box = await page.getByRole(name === deFinance.legacyOpenItems.customerFilter ? 'combobox' : 'button', { name }).boundingBox()
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    const searchBox = await page.getByRole('searchbox', { name: deFinance.legacyOpenItems.search }).boundingBox()
    expect(searchBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    await attach(page, testInfo, 'legacy-open-items-list-de-375')
  })

  test('keeps remaining visible and doc numbers on one line at 768px with the sidebar open', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await page.setViewportSize({ width: 768, height: 1024 })
    await mockOpenItems(page, ITEMS.map((item) => ({ ...item, doc_no: 'RE-A-3002', customer_name: 'Autohaus Mustermann GmbH' })))
    await page.goto('/finance/legacy-open-items')
    const cards = page.getByTestId('legacy-open-item-card')
    await expect(cards).toHaveCount(3)
    await expect(page.getByTestId('legacy-open-item-row').first()).toBeHidden()
    await expect(page.getByRole('navigation').first()).toBeVisible()
    await expect(cards.first().getByText('70,00')).toBeVisible()
    const overflow = await page.evaluate(() => ({
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      main: (document.querySelector('main')?.scrollWidth ?? 0) - (document.querySelector('main')?.clientWidth ?? 0),
    }))
    expect(overflow).toEqual({ page: 0, main: 0 })
    const height = (await cards.first().getByText('RE-A-3002').boundingBox())?.height ?? 0
    expect(height).toBeLessThan(30)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'legacy-open-items-list-de-768')
  })

  test('shows the table without overflow at 1024px', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await page.setViewportSize({ width: 1024, height: 768 })
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    const rows = page.getByTestId('legacy-open-item-row')
    await expect(rows).toHaveCount(3)
    await expect(rows.first()).toBeVisible()
    await expect(page.getByTestId('legacy-open-item-card').first()).toBeHidden()
    const overflow = await page.evaluate(() => {
      const el = document.querySelector('table')?.parentElement
      return el ? el.scrollWidth - el.clientWidth : -1
    })
    expect(overflow).toBe(0)
    await expect(rows.first().getByText('70,00')).toBeVisible()
    const height = (await rows.first().getByText('OLD-001').boundingBox())?.height ?? 0
    expect(height).toBeLessThan(60)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'legacy-open-items-list-de-1024')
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

  test('exports the CSV in the UI language without console or network errors', async ({ page }, testInfo) => {
    const problems = watchErrors(page)
    page.on('requestfailed', (request) => {
      if (request.url().includes('/api/finance/legacy-open-items')) problems.push(`failed ${request.url()}`)
    })
    await mockOpenItems(page)
    let acceptLanguage: string | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items/export'), async (route) => {
      acceptLanguage = route.request().headers()['accept-language']
      await route.fulfill({
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        body: '\uFEFFKunde;Art;Beleg\r\nMuster GmbH;Rechnung;OLD-001\r\n',
      })
    })
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: deFinance.legacyOpenItems.export }).click()
    await downloadPromise
    expect(acceptLanguage).toBe('de')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    expect(problems).toEqual([])
    await attach(page, testInfo, 'legacy-open-items-export-de-1280')
  })

  test('WHEN a document number is typed in Cmd+K THEN the item is found and Enter opens the list filtered on it', async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && errors.push(message.text()))
    page.on('pageerror', (error) => errors.push(error.message))
    page.on(
      'response',
      (response) =>
        response.status() >= 400 &&
        /\/api\/(search|finance\/legacy-open-items)/.test(response.url()) &&
        errors.push(`${response.status()} ${response.url()}`),
    )
    page.on('requestfailed', (request) => /\/api\/(search|finance\/legacy-open-items)/.test(request.url()) && errors.push(`failed ${request.url()}`))
    await mockOpenItems(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/x-ndjson',
        body: `${JSON.stringify({
          type: 'legacy_open_item',
          results: [
            {
              type: 'legacy_open_item',
              id: 'oi-1',
              title: 'OLD-001',
              subtitle: 'Muster GmbH · 1234.50 EUR',
              href: '/finance/legacy-open-items?search=OLD-001',
              score: 1,
            },
          ],
        })}\n`,
      }),
    )
    await page.goto('/dashboard')
    await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible()
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder(deNav.globalSearch.placeholder).fill('OLD-001')
    const option = page.getByRole('option', { name: /OLD-001.*Muster GmbH · €\s1\.234,50/ })
    await expect(option).toBeVisible()
    await expect(page.getByRole('listbox').getByText(deNav.globalSearch.groups.legacyOpenItem)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-cmdk-docno-hit-de-1280')

    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/finance\/legacy-open-items\?search=OLD-001$/)
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await expect(page.getByTestId('legacy-open-item-row')).toContainText('OLD-001')
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('70,00')
    await attach(page, testInfo, 'legacy-open-items-docno-filtered-de-1280')

    await expect(page.getByRole('searchbox', { name: deFinance.legacyOpenItems.search })).toHaveValue('OLD-001')
    await page.getByRole('searchbox', { name: deFinance.legacyOpenItems.search }).fill('')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    expect(errors).toEqual([])
  })

  test('offers the CSV export in Cmd+K on the page', async ({ page }) => {
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await page.keyboard.press('Control+k')
    await page.getByPlaceholder(deNav.globalSearch.placeholder).fill(deFinance.legacyOpenItems.export)
    await expect(page.getByRole('option', { name: new RegExp(deFinance.legacyOpenItems.export) })).toBeVisible()
  })

  const BADGE_CASES = [
    { name: 'red for an overdue receivable', summary: { count: 2, overdue_count: 1, net_open_amount: '58.00' }, amount: '58,00', destructive: true, shot: 'legacy-open-items-customer-badge-de-1280' },
    { name: 'neutral for a credit-only customer', summary: { count: 1, overdue_count: 0, net_open_amount: '-120.00' }, amount: '120,00', destructive: false, shot: 'legacy-open-items-customer-badge-credit-de-1280' },
  ]
  for (const badgeCase of BADGE_CASES) {
    test(`shows the net open amount badge on the customer detail: ${badgeCase.name}`, async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
        route.fulfill({
          json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }),
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (route) =>
        route.fulfill({
          json: { customer_id: CUSTOMER_ID, as_of: '2026-11-01', currency: 'EUR', ...badgeCase.summary },
        }),
      )
      await page.goto(`/customers/${CUSTOMER_ID}`)
      const badge = page.getByTestId('legacy-open-items-badge')
      await expect(badge).toContainText(deCustomers.detail.legacyOpenItems.split('{{')[0].trim())
      await expect(badge).toContainText(badgeCase.amount)
      if (badgeCase.destructive) {
        await expect(badge).toHaveClass(/bg-destructive/)
      } else {
        await expect(badge).toHaveClass(/bg-secondary/)
        await expect(badge).not.toHaveClass(/bg-destructive/)
      }
      await attach(page, testInfo, badgeCase.shot)
    })
  }
})
