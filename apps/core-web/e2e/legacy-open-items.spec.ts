import { expect, test, type Page } from '@playwright/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import enFinance from '../../../locales/en/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'

test.beforeEach(async ({ page }) => { await mockNoLegacyDocuments(page) })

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
    days_overdue: 51,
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
    days_overdue: 0,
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
    days_overdue: 0,
  },
]

const AGE_RANGES = {
  DAYS_1_30: [1, 30],
  DAYS_31_60: [31, 60],
  DAYS_61_90: [61, 90],
  DAYS_91_PLUS: [91, Infinity],
} as const

const inGroup = (item: (typeof ITEMS)[number], bucket: keyof typeof AGE_RANGES) =>
  item.overdue && item.days_overdue >= AGE_RANGES[bucket][0] && item.days_overdue <= AGE_RANGES[bucket][1]

/** Like the API: past instalments only, or the whole remaining amount of an overdue item without instalments. */
function overdueSum(items: typeof ITEMS) {
  return items
    .filter((item) => item.overdue)
    .reduce((total, item) => total + Number(item.instalments.length ? item.overdue_amount : item.remaining_amount), 0)
}

function sorted(items: typeof ITEMS, params: URLSearchParams) {
  const field = params.get('sort')
  if (!field) return items
  const value = (item: (typeof ITEMS)[number]) =>
    field === 'remaining' ? Number(item.remaining_amount) : field === 'customer' ? item.customer_name : (item.due_date ?? '9999')
  const sign = params.get('direction') === 'desc' ? -1 : 1
  return [...items].sort((a, b) => sign * (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0))
}

/** The list API: filters apply to rows and totals, the customer options always cover the whole snapshot. */
function list(all: typeof ITEMS, params: URLSearchParams, pageSize = 50) {
  const matching = all.filter(
    (item) =>
      (params.get('overdue') !== 'true' || item.overdue) &&
      (params.get('includeSettled') === 'true' || Number(item.remaining_amount) !== 0) &&
      (!params.get('customerId') || item.customer_id === params.get('customerId')) &&
      (!params.get('search') ||
        item.doc_no.toLowerCase().startsWith(params.get('search')!.toLowerCase()) ||
        item.customer_name.toLowerCase().includes(params.get('search')!.toLowerCase())),
  )
  const bucket = params.get('bucket') as keyof typeof AGE_RANGES | null
  const items = sorted(bucket ? matching.filter((item) => inGroup(item, bucket)) : matching, params)
  const sum = items.reduce((total, item) => total + Number(item.remaining_amount), 0)
  const aging = {
    buckets: (Object.keys(AGE_RANGES) as (keyof typeof AGE_RANGES)[]).map((key) => {
      const group = matching.filter((item) => inGroup(item, key))
      return { bucket: key, count: group.length, overdue_amount: overdueSum(group).toFixed(2) }
    }),
  }
  const pageNumber = Number(params.get('page') ?? 1)
  return {
    as_of: '2026-11-01',
    items: items.slice((pageNumber - 1) * pageSize, pageNumber * pageSize),
    page: pageNumber,
    page_size: pageSize,
    total: items.length,
    totals: { remaining_amount: sum.toFixed(2), overdue_amount: overdueSum(items).toFixed(2) },
    aging,
  }
}

/** Per-customer totals of the same filtered items, largest open amount first (like the backend). */
function customerTotals(all: typeof ITEMS, params: URLSearchParams) {
  const filtered = list(all, new URLSearchParams(params), all.length || 1)
  const groups = new Map<string | null, typeof ITEMS>()
  for (const item of filtered.items) groups.set(item.customer_id, [...(groups.get(item.customer_id) ?? []), item])
  const money = (rows: typeof ITEMS) => rows.reduce((total, item) => total + Number(item.remaining_amount), 0).toFixed(2)
  const items = [...groups]
    .map(([customer_id, rows]) => ({
      customer_id,
      customer_name: rows[0].customer_name,
      count: rows.length,
      remaining_amount: money(rows),
      overdue_amount: overdueSum(rows).toFixed(2),
    }))
    .sort((a, b) => Number(b.remaining_amount) - Number(a.remaining_amount))
  return { as_of: filtered.as_of, items, page: 1, page_size: 50, total: items.length, totals: filtered.totals, aging: filtered.aging }
}

function customerOptions(all: typeof ITEMS, params: URLSearchParams) {
  const needle = (params.get('search') ?? '').toLowerCase()
  const id = params.get('customerId')
  const options = [...new Map(all.filter((item) => item.customer_id).map((item) => [item.customer_id, item.customer_name]))]
    .filter(([customerId, name]) => (!id || customerId === id) && name.toLowerCase().includes(needle))
    .map(([customer_id, customer_name]) => ({ customer_id, customer_name }))
  return { options, has_more: false }
}

async function mockOpenItems(page: Page, items = ITEMS, status = 200, pageSize = 50) {
  // The owner and admin page asks what can be closed (AUT-2970): nothing, unless a test says otherwise.
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items/closure'), (route) =>
    route.fulfill({ json: { legal_entities: [] } }),
  )
  for (const [path, respond] of [
    ['customers', customerTotals],
    ['customer-options', customerOptions],
  ] as const) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/${path}`), (route) =>
      route.fulfill({ status, json: status === 200 ? respond(items, new URL(route.request().url()).searchParams) : {} }),
    )
  }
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
  page.on('requestfailed', (request) => {
    if (request.url().includes('/api/finance/legacy-open-items')) errors.push(`failed: ${request.url()}`)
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

  test('WHEN the list opens THEN settled items are hidden; WHEN "Show settled" is on THEN they show with a badge', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    const settled = { ...ITEMS[2], id: 'oi-settled', doc_no: 'OLD-SETTLED', original_amount: '30.00', remaining_amount: '0.00', overdue: false }
    await mockOpenItems(page, [settled, ...ITEMS])
    await page.goto('/finance/legacy-open-items')
    const rows = page.getByTestId('legacy-open-item-row')
    await expect(rows).toHaveCount(3)
    await expect(page.getByText('OLD-SETTLED')).toHaveCount(0)
    await attach(page, testInfo, 'legacy-open-items-settled-hidden-de-1280')

    await page.getByRole('button', { name: deFinance.legacyOpenItems.showSettled }).click()
    await expect(rows).toHaveCount(4)
    await expect(rows.filter({ hasText: 'OLD-SETTLED' }).getByText(deFinance.legacyOpenItems.settled, { exact: true })).toBeVisible()
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('88,00')
    await attach(page, testInfo, 'legacy-open-items-settled-shown-de-1280')

    await page.setViewportSize({ width: 375, height: 812 })
    const toggle = page.getByRole('button', { name: deFinance.legacyOpenItems.showSettled })
    expect((await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await expect(page.getByTestId('legacy-open-item-card').filter({ hasText: 'OLD-SETTLED' })).toContainText(deFinance.legacyOpenItems.settled)
    await attach(page, testInfo, 'legacy-open-items-settled-shown-de-375')
    expect(errors).toEqual([])
  })

  for (const role of ['ADMIN', 'ACCOUNTING'] as const) {
    test(`AUT-2967: without an import the empty page guides ${role} (375px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      const errors = watchErrors(page)
      await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
      await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
        route.fulfill({
          json: {
            userId: 'user-1',
            email: 'user@example.com',
            tenantId: 'tenant-1',
            activeRole: role,
            activeSiteId: 'site-1',
            defaultLocale: 'de',
            preferredLocale: null,
            customFieldsEnabled: false,
            memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role }],
          },
        }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items'), (route) =>
        route.fulfill({ json: { ...list([], new URLSearchParams()), as_of: null } }),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items/closure'), (route) =>
        route.fulfill({ json: { legal_entities: [] } }),
      )
      await page.goto('/finance/legacy-open-items')
      const link = page.getByRole('link', { name: deFinance.legacyOpenItems.importAction })
      if (role === 'ADMIN') {
        await expect(page.getByText(deFinance.legacyOpenItems.noImport)).toBeVisible()
        await expect(link).toHaveAttribute('href', '/settings/data-import?entity=LEGACY_OPEN_ITEM')
        await expect.poll(async () => Math.round((await link.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
        await attach(page, testInfo, 'legacy-open-items-empty-admin-de-375')
        await link.click()
        await expect(page).toHaveURL(/\/settings\/data-import\?entity=LEGACY_OPEN_ITEM$/)
      } else {
        await expect(page.getByText(deFinance.legacyOpenItems.askAdmin)).toBeVisible()
        await expect(link).toHaveCount(0)
        await attach(page, testInfo, 'legacy-open-items-empty-accounting-de-375')
      }
      expect(errors).toEqual([])
    })
  }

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
      overdue: true,
      days_overdue: 36,
    }
    const problems = watchErrors(page)
    await mockOpenItems(page, [split, ITEMS[2]])
    await page.goto('/finance/legacy-open-items')
    await page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly }).click()
    const row = page.getByTestId('legacy-open-item-row')
    await expect(row).toHaveCount(1)
    await expect(row.getByText(/Überfällig seit \d+ Tagen/).first()).toBeVisible()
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

  for (const locale of ['de', 'en'] as const) {
    test(`AUT-2973: open and overdue sums stand side by side, without the future instalment (${locale})`, async ({ page }, testInfo) => {
      const labels = locale === 'de' ? deFinance.legacyOpenItems : enFinance.legacyOpenItems
      // Amounts keep the Austrian format in both languages (formatCurrency).
      const [open, overdue] = ['1.050,00', '750,00']
      const due = { ...ITEMS[0], doc_no: 'RE-A-1001', original_amount: '450.00', remaining_amount: '450.00' }
      const rates = {
        ...ITEMS[0],
        id: 'oi-5',
        doc_no: 'RE-A-2001',
        original_amount: '600.00',
        remaining_amount: '600.00',
        instalments: [
          { due_date: '2026-11-15', remaining_amount: '300.00', overdue: true },
          { due_date: '2026-12-25', remaining_amount: '300.00', overdue: false },
        ],
        overdue_instalment_count: 1,
        overdue_amount: '300.00',
      }
      const problems = watchErrors(page)
      await page.addInitScript((value) => window.localStorage.setItem('acp:ui-language', value), locale)
      await mockOpenItems(page, [due, rates])
      await page.goto('/finance/legacy-open-items')
      const openTotal = page.getByTestId('legacy-open-items-total')
      const overdueTotal = page.getByTestId('legacy-open-items-overdue-total')
      const expectBoth = async () => {
        await expect(openTotal).toContainText(labels.total.split('{{')[0])
        await expect(openTotal).toContainText(open)
        await expect(overdueTotal).toContainText(labels.overdueTotal.split('{{')[0])
        await expect(overdueTotal).toContainText(overdue)
      }
      await expectBoth()
      await attach(page, testInfo, `legacy-open-items-totals-unfiltered-${locale}-1280`)

      await page.getByRole('button', { name: labels.overdueOnly }).click()
      await expect(page).toHaveURL(/overdue=true/)
      await expectBoth()
      await attach(page, testInfo, `legacy-open-items-totals-overdue-filter-${locale}-1280`)

      await page.setViewportSize({ width: 375, height: 812 })
      await expect(overdueTotal).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      await attach(page, testInfo, `legacy-open-items-totals-overdue-filter-${locale}-375`)
      expect(problems).toEqual([])
    })
  }

  test('WHEN overdue items load THEN no DOM nesting error and no div inside a paragraph (AUT-1365)', async ({ page }, testInfo) => {
    const problems = watchErrors(page)
    await mockOpenItems(page)
    for (const [width, height] of [
      [1280, 800],
      [375, 812],
    ]) {
      await page.setViewportSize({ width, height })
      await page.goto('/finance/legacy-open-items')
      await expect(page.getByTestId('legacy-open-item-card').first()).toBeAttached()
      await expect(page.getByText(/Überfällig seit \d+ Tagen/).first()).toBeAttached()
      expect(await page.locator('p div').count()).toBe(0)
      if (width === 375) {
        await expect(page.getByTestId('legacy-open-item-card').first().getByText(/Überfällig seit \d+ Tagen/)).toBeVisible()
      }
      await attach(page, testInfo, `legacy-open-items-overdue-badge-no-nesting-error-de-${width}`)
    }
    expect(problems).toEqual([])
  })

  test('WHEN the customer view opens THEN count, open and overdue per customer are listed by amount and the total equals the item list; WHEN a customer is clicked THEN their items show (AUT-2984)', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    const total = page.getByTestId('legacy-open-items-total')
    await expect(total).toContainText('88,00')

    await page.getByRole('tab', { name: deFinance.legacyOpenItems.views.customers }).click()
    const rows = page.getByTestId('legacy-open-item-customer-row')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).toContainText('Muster GmbH')
    await expect(rows.nth(0)).toContainText('58,00')
    await expect(rows.nth(0)).toContainText('70,00')
    await expect(rows.nth(1)).toContainText('Beta GmbH')
    await expect(total).toContainText('88,00')
    await attach(page, testInfo, 'legacy-open-items-customers-de-1280')

    await page.setViewportSize({ width: 375, height: 812 })
    const cards = page.getByTestId('legacy-open-item-customer-card')
    await expect(cards).toHaveCount(2)
    const link = cards.first().getByRole('link', { name: 'Muster GmbH' })
    await expect.poll(async () => Math.round((await link.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    for (const name of Object.values(deFinance.legacyOpenItems.views)) {
      await expect.poll(async () => Math.round((await page.getByRole('tab', { name }).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    expect(await page.evaluate(() => document.body.scrollWidth - document.body.clientWidth)).toBeLessThanOrEqual(1)
    await attach(page, testInfo, 'legacy-open-items-customers-de-375')

    await link.click()
    await expect(page).toHaveURL(new RegExp(`/finance/legacy-open-items\\?customerId=${CUSTOMER_ID}$`))
    await expect(page.getByTestId('legacy-open-item-card')).toHaveCount(2)
    await expect(total).toContainText('58,00')
    await expect(page.getByRole('combobox', { name: deFinance.legacyOpenItems.customerFilter })).toContainText('Muster GmbH')
    await attach(page, testInfo, 'legacy-open-items-customers-click-through-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN the customer view has no items THEN the empty text shows; WHEN loading fails THEN an error with retry shows (AUT-2984)', async ({ page }, testInfo) => {
    await mockOpenItems(page, [] as typeof ITEMS)
    await page.goto('/finance/legacy-open-items?tab=customers')
    await expect(page.getByText(deFinance.legacyOpenItems.empty)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-customers-empty-de-1280')

    await mockOpenItems(page, ITEMS, 500)
    await page.reload()
    await expect(page.getByText(deFinance.legacyOpenItems.loadFailed)).toBeVisible()
    await expect(page.getByRole('button', { name: deCommon.actions.retry })).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-customers-error-de-1280')
  })

  test('WHEN the customer filter opens THEN it asks the server; WHEN a name is typed THEN the server narrows the choices (AUT-2984)', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await mockOpenItems(page)
    const optionRequests: string[] = []
    page.on('request', (request) => {
      if (request.url().includes('/customer-options')) optionRequests.push(new URL(request.url()).search)
    })
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    expect(optionRequests).toEqual([])

    await page.getByRole('combobox', { name: deFinance.legacyOpenItems.customerFilter }).click()
    await expect(page.getByRole('option')).toHaveCount(3)
    await page.getByPlaceholder(deFinance.legacyOpenItems.customerSearchPlaceholder).fill('bet')
    await expect(page.getByRole('option')).toHaveCount(1)
    expect(optionRequests).toContain('?search=bet')
    await attach(page, testInfo, 'legacy-open-items-customer-filter-search-de-1280')

    await page.getByPlaceholder(deFinance.legacyOpenItems.customerSearchPlaceholder).fill('zzz')
    await expect(page.getByText(deFinance.legacyOpenItems.customerEmpty)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-customer-filter-empty-de-1280')

    await page.getByPlaceholder(deFinance.legacyOpenItems.customerSearchPlaceholder).fill('bet')
    await page.getByRole('option', { name: 'Beta GmbH' }).click()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await expect(page.getByTestId('legacy-open-items-total')).toContainText('30,00')
    await attach(page, testInfo, 'legacy-open-items-customer-filter-picked-de-1280')
    expect(errors).toEqual([])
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

  test('AUT-2387: WHEN a search is typed THEN it stays in the URL across reload and back from the customer; WHEN cleared THEN the parameter is gone', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items?page=1')
    const searchbox = page.getByRole('searchbox', { name: deFinance.legacyOpenItems.search })
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await searchbox.fill('OLD-001')
    await expect(page).toHaveURL(/\/finance\/legacy-open-items\?search=OLD-001$/)
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)

    await page.reload()
    await expect(searchbox).toHaveValue('OLD-001')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await attach(page, testInfo, 'legacy-open-items-typed-search-reload-de-1280')

    await page.getByTestId('legacy-open-item-row').getByRole('link', { name: 'Muster GmbH' }).click()
    await expect(page).toHaveURL(new RegExp(`/customers/${CUSTOMER_ID}`))
    await page.goBack()
    await expect(page).toHaveURL(/\/finance\/legacy-open-items\?search=OLD-001$/)
    await expect(searchbox).toHaveValue('OLD-001')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(1)
    await attach(page, testInfo, 'legacy-open-items-typed-search-back-de-1280')

    await searchbox.fill('')
    await expect(page).toHaveURL(/\/finance\/legacy-open-items$/)
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await attach(page, testInfo, 'legacy-open-items-typed-search-cleared-de-1280')
    expect(errors).toEqual([])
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
        json: { customer_id: CUSTOMER_ID, as_of: '2026-11-01', currency: 'EUR', count: 2, debit_count: 2, overdue_count: 1, net_open_amount: '58.00' },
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

    // AUT-1360: the customer badge is a keyboard-reachable link to the list filtered on this customer.
    await page.goto(`/customers/${CUSTOMER_ID}`)
    const badge = page.getByTestId('legacy-open-items-badge')
    await expect(badge).toHaveAttribute('href', `/finance/legacy-open-items?customerId=${CUSTOMER_ID}`)
    await expect(badge).toHaveAttribute('title', '2 Posten, davon 1 überfällig, Stand 01. Nov. 2026')
    await expect(page.getByTestId('legacy-open-items-badge-detail')).toHaveText('2 Posten, davon 1 überfällig, Stand 01. Nov. 2026')
    for (let i = 0; i < 120 && !(await badge.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab')
    await expect(badge).toBeFocused()
    await attach(page, testInfo, 'legacy-open-items-badge-link-focused-de-1280')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/finance/legacy-open-items\\?customerId=${CUSTOMER_ID}$`))
    await expect(rows).toHaveCount(2)
    await attach(page, testInfo, 'legacy-open-items-badge-opens-filtered-list-de-1280')
    expect(errors).toEqual([])
  })

  test('is usable at 375px with 44px targets and no horizontal scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOpenItems(page)
    await test.step('375px: cards, 44px targets and no horizontal scroll', async () => {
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

    await test.step('1024px: the table shows without overflow and doc numbers stay compact', async () => {
      const errors = watchErrors(page)
      await page.setViewportSize({ width: 1024, height: 768 })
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

  for (const width of [375, 1280]) {
    test(`WHEN the list API fails THEN "Erneut versuchen" reloads with the same filter without a page reload (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = watchErrors(page)
      let fail = true
      let releaseLoad: () => void = () => {}
      const gate = new Promise<void>((resolve) => {
        releaseLoad = resolve
      })
      const urls: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items'), async (route) => {
        const url = new URL(route.request().url())
        urls.push(url.search)
        if (fail) {
          await route.fulfill({ status: 400, contentType: 'application/json', body: '{}' })
          return
        }
        await gate
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(list(ITEMS, url.searchParams)) })
      })
      await page.goto('/finance/legacy-open-items?overdue=true')
      await expect(page.getByText(deFinance.legacyOpenItems.loadFailed)).toBeVisible()
      await expect(page.getByRole('button', { name: deFinance.legacyOpenItems.overdueOnly })).toHaveAttribute('aria-pressed', 'true')
      await attach(page, testInfo, `legacy-open-items-error-retry-de-${width}`)

      // The one intentional failure is expected; everything after the retry must be clean.
      errors.length = 0
      await page.evaluate(() => {
        ;(window as unknown as { __noReload: boolean }).__noReload = true
      })
      fail = false
      await page.getByRole('button', { name: deCommon.actions.retry }).click()
      const skeleton = page.getByTestId('legacy-open-items-skeleton')
      await expect(skeleton).toBeVisible()
      if (width >= 1024) await expect(skeleton.locator('tbody tr').first()).toBeVisible()
      else await expect(skeleton.locator('.space-y-2').first()).toBeVisible()
      await attach(page, testInfo, `legacy-open-items-skeleton-de-${width}`)
      releaseLoad()
      await expect(page.getByTestId(width >= 1024 ? 'legacy-open-item-row' : 'legacy-open-item-card')).toHaveCount(1)
      await expect(page.getByText(deFinance.legacyOpenItems.loadFailed)).toBeHidden()
      expect(urls.at(-1)).toContain('overdue=true')
      expect(await page.evaluate(() => (window as unknown as { __noReload?: boolean }).__noReload)).toBe(true)
      expect(errors).toEqual([])
      await attach(page, testInfo, `legacy-open-items-retry-loaded-de-${width}`)
    })
  }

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

  const BADGE_CASES = [
    { name: 'red for an overdue receivable', summary: { count: 2, debit_count: 2, overdue_count: 1, net_open_amount: '58.00' }, label: /^Vorsystem offen: .*58,00.* \(1 überfällig\)$/, destructive: true, shot: 'de-1280' },
    { name: 'neutral for a credit-only customer', summary: { count: 1, debit_count: 0, overdue_count: 0, net_open_amount: '-120.00' }, label: /^Vorsystem: Guthaben .*120,00$/, destructive: false, shot: 'credit-de-1280' },
    { name: 'neutral when a credit covers the overdue item', summary: { count: 2, debit_count: 1, overdue_count: 1, net_open_amount: '-485.00' }, label: /^Vorsystem: Guthaben .*485,00, 1 Posten zu verrechnen$/, destructive: false, shot: 'credit-offset-de-1280' },
    { name: 'neutral for a zero balance with an overdue item', summary: { count: 2, debit_count: 1, overdue_count: 1, net_open_amount: '0.00' }, label: /^Vorsystem: ausgeglichen, 1 Posten zu verrechnen$/, destructive: false, shot: 'balanced-de-1280' },
    { name: 'the covering credit in English', lang: 'en', summary: { count: 2, debit_count: 1, overdue_count: 1, net_open_amount: '-485.00' }, label: /^Legacy: credit .*485,00, 1 item to offset$/, destructive: false, shot: 'credit-offset-en-1280' },
  ]
  for (const badgeCase of BADGE_CASES) {
    test(`shows the net open amount badge on the customer detail: ${badgeCase.name}`, async ({ page }, testInfo) => {
      await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), badgeCase.lang ?? 'de')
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
      // AUT-2473: short text (max ~60 characters), one line at 1280px; a long one may wrap once at 375px, never scroll.
      const visibleText = (await badge.locator('span:not(.sr-only)').first().innerText()).trim()
      expect(visibleText.length).toBeLessThanOrEqual(60)
      expect(visibleText).toMatch(badgeCase.label)
      for (const width of [1280, 375]) {
        await page.setViewportSize({ width, height: 800 })
        // One client rect per rendered line of the text: more than one means the badge wrapped.
        const lineCount = await badge.locator('span:not(.sr-only)').first().evaluate((el) => {
          const range = document.createRange()
          range.selectNodeContents(el)
          return new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size
        })
        expect(lineCount).toBeLessThanOrEqual(width === 1280 ? 1 : 2)
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
        await attach(page, testInfo, `legacy-open-items-customer-badge-${badgeCase.shot}-short-${width}`)
      }
      await page.setViewportSize({ width: 1280, height: 800 })
      if (badgeCase.destructive) {
        await expect(badge).toHaveClass(/bg-destructive/)
      } else {
        await expect(badge).toHaveClass(/bg-secondary/)
        await expect(badge).not.toHaveClass(/bg-destructive/)
      }
      await attach(page, testInfo, `legacy-open-items-customer-badge-${badgeCase.shot}`)
    })
  }

  test('shows no badge on the customer detail when the customer has no legacy items', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }) }),
    )
    const summaryCall = page.waitForResponse((res) => res.url().includes(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (route) =>
      route.fulfill({
        json: { customer_id: CUSTOMER_ID, as_of: '2026-11-01', currency: 'EUR', count: 0, overdue_count: 0, net_open_amount: '0.00' },
      }),
    )
    await page.goto(`/customers/${CUSTOMER_ID}`)
    await summaryCall
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('legacy-open-items-badge')).toHaveCount(0)
    await expect(page.getByTestId('overdue-invoices-hint')).toHaveCount(0)
    await attach(page, testInfo, 'legacy-open-items-customer-badge-none-de-1280')
  })

  test('AUT-1370: seed-shaped snapshot of 64 items shows the as-of date and a second page', async ({ page }, testInfo) => {
    // Same shape as the UI audit seed snapshot: 9 mixed items plus one customer with 55 items.
    const moser = { id: '33333333-3333-4333-8333-333333333333', name: 'Gerhard Moser' }
    const paged = Array.from({ length: 55 }, (_, index) => ({
      ...ITEMS[0],
      id: `oi-p${index + 1}`,
      customer_id: moser.id,
      customer_name: moser.name,
      doc_no: `OP-P${index + 1}`,
      original_amount: `${100 + index}.00`,
      remaining_amount: `${100 + index}.00`,
    }))
    const mixed = Array.from({ length: 9 }, (_, index) => ({ ...ITEMS[2], id: `oi-m${index + 1}`, doc_no: `OP-${index + 1}` }))
    await mockOpenItems(page, [...mixed, ...paged])
    await page.goto('/finance/legacy-open-items')

    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(50)
    await expect(page.getByText(deFinance.legacyOpenItems.asOf.split('{{')[0].trim()).first()).toBeVisible()
    await expect(page.getByTestId('legacy-open-items-page')).toContainText('1')
    await attach(page, testInfo, 'legacy-open-items-seed-snapshot-page1-de-1280')

    await page.getByRole('button', { name: deFinance.legacyOpenItems.nextPage }).click()
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(14)
    await attach(page, testInfo, 'legacy-open-items-seed-snapshot-page2-de-1280')
  })

  test('WHEN the snapshot is 150 days old THEN its age is highlighted and missing payments are named', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2027-03-31T12:00:00Z'))
    const errors = watchErrors(page)
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    const stand = page.getByTestId('legacy-open-items-stand')
    await expect(stand).toContainText('vor 150 Tagen')
    await expect(stand).toContainText(deFinance.legacyOpenItems.asOfNote)
    await expect(stand).toHaveAttribute('data-stale', 'true')
    await attach(page, testInfo, 'legacy-open-items-stand-stale-de-1280')

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(stand).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await attach(page, testInfo, 'legacy-open-items-stand-stale-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN the snapshot is recent THEN the age shows without a warning', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-11-06T12:00:00Z'))
    await mockOpenItems(page)
    await page.goto('/finance/legacy-open-items')
    const stand = page.getByTestId('legacy-open-items-stand')
    await expect(stand).toContainText('vor 5 Tagen')
    await expect(stand).toContainText(deFinance.legacyOpenItems.asOfNote)
    await expect(stand).toHaveAttribute('data-stale', 'false')
    await attach(page, testInfo, 'legacy-open-items-stand-recent-de-1280')
  })

  const FLAG_URL = `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/overdue-flag`
  const SUMMARY_URL = `/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`

  async function openCustomerAsSales(
    page: Page,
    flag: { status: number; json: unknown },
    as: { role: 'SALES' | 'ADMIN'; summary: { status: number; json: unknown } } = { role: 'SALES', summary: { status: 403, json: {} } },
  ) {
    const errors = trackErrors(page, flag.status >= 400 ? { status: flag.status, urlSuffix: '/overdue-flag' } : undefined)
    const summaryCalls: string[] = []
    await page.addInitScript((role) => window.localStorage.setItem('e2e-active-role', role), as.role)
    await ensureDefaultScopeContextHandshake(page)
    for (const path of ['/api/me/sites', '/api/saved-views']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
      )
    }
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
      route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(SUMMARY_URL), (route) => {
      summaryCalls.push(route.request().url())
      return route.fulfill(as.summary)
    })
    await page.route(AutoCorePage.apiRouteMatcher(FLAG_URL), (route) => route.fulfill(flag))
    await page.goto(`/customers/${CUSTOMER_ID}`)
    return { summaryCalls, errors }
  }

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 800 },
  ]) {
    test(`AUT-1362: SALES sees an amount-free overdue hint at ${viewport.width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const { summaryCalls, errors } = await openCustomerAsSales(page, {
        status: 200,
        json: { customer_id: CUSTOMER_ID, has_overdue: true, as_of: '2026-07-22' },
      })
      const hint = page.getByTestId('overdue-invoices-hint')
      // One hint for legacy items and ACP invoices together (AUT-2823).
      await expect(hint).toHaveCount(1)
      await expect(hint).toHaveText(
        `${deCustomers.detail.overdueInvoicesHint} · ${deCustomers.detail.overdueInvoicesHintAsOf.replace('{{date}}', '22. Juli 2026')}`,
      )
      await expect(hint).not.toContainText(/€|EUR|\d,\d{2}/)
      await expect(page.getByTestId('legacy-open-items-badge')).toHaveCount(0)
      expect(summaryCalls).toHaveLength(0)
      expect(errors).toEqual([])
      await attach(page, testInfo, `overdue-invoices-hint-sales-customer-de-${viewport.width}`)
    })
  }

  test('AUT-2980: SALES sees no hint for a customer whose credit covers the overdue item at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    const { summaryCalls, errors } = await openCustomerAsSales(page, {
      status: 200,
      json: { customer_id: CUSTOMER_ID, has_overdue: false },
    })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await expect(page.getByTestId('overdue-invoices-hint')).toHaveCount(0)
    await expect(page.getByTestId('legacy-open-items-badge')).toHaveCount(0)
    expect(summaryCalls).toHaveLength(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'overdue-invoices-hint-sales-customer-credit-de-375')
  })

  for (const noHint of [
    { name: 'the customer has no overdue legacy items', flag: { status: 200, json: { customer_id: CUSTOMER_ID, has_overdue: false } }, shot: 'none' },
    { name: 'the flag request fails', flag: { status: 500, json: { message: 'boom' } }, shot: 'error' },
  ]) {
    test(`AUT-1362: SALES sees no hint when ${noHint.name}`, async ({ page }, testInfo) => {
      const { errors } = await openCustomerAsSales(page, noHint.flag)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await expect(page.getByTestId('overdue-invoices-hint')).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(page, testInfo, `overdue-invoices-hint-sales-customer-${noHint.shot}-de-1280`)
    })
  }

  const CANDIDATE = { legal_entity_id: 'le-1', legal_entity_name: 'Muster Autohaus GmbH', count: 3, remaining_amount: '88.00', as_of: '2026-11-01' }
  const closeButton = (page: Page) => page.getByRole('button', { name: deFinance.legacyOpenItems.close.action })

  /** A stock that is gone once closed; `postStatus` other than 204 refuses the closure. */
  async function mockClosableStock(page: Page, postStatus = 204) {
    const posted: unknown[] = []
    let closed = false
    await mockOpenItems(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items'), (route) =>
      // Like the backend: without a current snapshot there is no snapshot day.
      route.fulfill({
        json: {
          ...list(closed ? [] : ITEMS, new URL(route.request().url()).searchParams),
          ...(closed ? { as_of: null, closed: true } : {}),
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items/closure'), (route) => {
      if (route.request().method() !== 'POST') return route.fulfill({ json: { legal_entities: closed ? [] : [CANDIDATE] } })
      posted.push(route.request().postDataJSON())
      if (postStatus !== 204) {
        return route.fulfill({ status: postStatus, json: { code: 'LEGACY_OPEN_ITEM_CLOSURE_OUTDATED' } })
      }
      closed = true
      return route.fulfill({ status: 204 })
    })
    return posted
  }

  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 375, height: 812 },
  ]) {
    test(`AUT-2970: admin closes the old items and the list is empty at ${viewport.width}px`, async ({ page }, testInfo) => {
      const errors = watchErrors(page)
      await page.setViewportSize(viewport)
      const posted = await mockClosableStock(page)
      await page.goto('/finance/legacy-open-items')
      await expect.poll(async () => Math.round((await closeButton(page).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await closeButton(page).click()

      const dialog = page.getByRole('alertdialog')
      const summary = dialog.getByTestId('legacy-close-summary')
      await expect(summary).toContainText('3')
      await expect(summary).toContainText('88,00')
      await expect(summary).toContainText('2026')
      const confirm = dialog.getByRole('button', { name: deFinance.legacyOpenItems.close.confirm })
      await expect.poll(async () => Math.round((await confirm.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await attach(page, testInfo, `legacy-open-items-close-confirm-de-${viewport.width}`)

      await confirm.click()
      await expect(page.getByText(deFinance.legacyOpenItems.empty)).toBeVisible()
      await expect(page.getByText(deFinance.legacyOpenItems.close.done)).toBeInViewport({ ratio: 1 })
      await expect(closeButton(page)).toHaveCount(0)
      expect(posted).toEqual([{ legal_entity_id: 'le-1', expected_count: 3, expected_remaining_amount: '88.00', expected_as_of: '2026-11-01' }])
      expect(errors).toEqual([])
      await attach(page, testInfo, `legacy-open-items-closed-empty-de-${viewport.width}`)
    })
  }

  test('AUT-2970: a changed stock is refused and the dialog stays with the reason', async ({ page }, testInfo) => {
    await mockClosableStock(page, 409)
    await page.goto('/finance/legacy-open-items')
    await closeButton(page).click()
    await page.getByRole('alertdialog').getByRole('button', { name: deFinance.legacyOpenItems.close.confirm }).click()
    await expect(page.getByText(deErrors.codes.LEGACY_OPEN_ITEM_CLOSURE_OUTDATED)).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-close-outdated-de-1280')
  })

  test('AUT-2970: accounting sees the list but no closing action', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
    await mockClosableStock(page)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-item-row')).toHaveCount(3)
    await expect(closeButton(page)).toHaveCount(0)
    await attach(page, testInfo, 'legacy-open-items-close-hidden-accounting-de-1280')
  })

  // Each role sees only one of the two: finance roles the badge, the counter (SALES) the amount-free hint.
  for (const after of [
    {
      role: 'ADMIN' as const,
      gone: 'badge',
      testId: 'legacy-open-items-badge',
      url: SUMMARY_URL,
      summary: { status: 200, json: { customer_id: CUSTOMER_ID, as_of: null, count: 0, overdue_count: 0, net_open_amount: '0.00', currency: 'EUR' } },
    },
    { role: 'SALES' as const, gone: 'hint', testId: 'overdue-invoices-hint', url: FLAG_URL, summary: { status: 403, json: {} } },
  ]) {
    test(`AUT-2970: after closing, ${after.role} sees no ${after.gone} on the customer`, async ({ page }, testInfo) => {
      // The admin's customer page also sums the ACP receivables: none here.
      await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) =>
        route.fulfill({ json: { referenceDate: '2026-11-01', totalOutstanding: '0.00', totalOverdue: '0.00', invoiceCount: 0, nonEurInvoiceCount: 0, buckets: [] } }),
      )
      // Absence proves something only once the answer that would show it has arrived.
      const answered = page.waitForResponse(AutoCorePage.apiRouteMatcher(after.url))
      const { errors } = await openCustomerAsSales(
        page,
        { status: 200, json: { customer_id: CUSTOMER_ID, has_overdue: false } },
        { role: after.role, summary: after.summary },
      )
      await (await answered).finished()
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Smith')
      await expect(page.getByTestId(after.testId)).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(page, testInfo, `legacy-open-items-closed-customer-${after.role.toLowerCase()}-de-1280`)
    })
  }
})

const ENTITY_ONE = '33333333-3333-4333-8333-333333333333'
const ENTITY_TWO = '44444444-4444-4444-8444-444444444444'
const ENTITIES = [
  { legal_entity_id: ENTITY_ONE, name: 'Autohaus Eins GmbH', as_of: '2026-12-18' },
  { legal_entity_id: ENTITY_TWO, name: 'Autohaus Zwei GmbH', as_of: '2026-11-29' },
]

/** Two legal entities: the first two items belong to the first one, the third to the second one. */
async function mockTwoEntities(page: Page) {
  const all = ITEMS.map((item, index) => {
    const entity = ENTITIES[index < 2 ? 0 : 1]
    return { ...item, legal_entity_id: entity.legal_entity_id, legal_entity_name: entity.name }
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items/closure'), (route) =>
    route.fulfill({ json: { legal_entities: [] } }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items'), async (route) => {
    const params = new URL(route.request().url()).searchParams
    const picked = params.get('legalEntityId')
    const body = list(all.filter((item) => !picked || item.legal_entity_id === picked), params)
    await route.fulfill({
      json: {
        ...body,
        legal_entities: ENTITIES.map((entity) => {
          const own = body.items.filter((item) => (item as (typeof all)[number]).legal_entity_id === entity.legal_entity_id)
          const sum = own.reduce((total, item) => total + Number(item.remaining_amount), 0)
          return { ...entity, count: own.length, remaining_amount: sum.toFixed(2), overdue_amount: overdueSum(own).toFixed(2) }
        }),
      },
    })
  })
}

test.describe('Legacy open items with two legal entities (AUT-2971)', () => {
  test('WHEN two legal entities have a snapshot THEN each item, date and sum is assigned and filterable', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockTwoEntities(page)
    await page.goto('/finance/legacy-open-items')
    const totals = page.getByTestId('legacy-open-items-entity-total')
    await expect(totals).toHaveCount(2)
    await expect(totals.nth(0)).toContainText(/Autohaus Eins GmbH: .*58,00.*Stand 18\. Dez\. 2026/)
    await expect(totals.nth(1)).toContainText(/Autohaus Zwei GmbH: .*30,00.*Stand 29\. Nov\. 2026/)
    await expect(page.getByTestId('legacy-open-items-total')).toHaveCount(0)
    const cards = page.getByTestId('legacy-open-item-card')
    await expect(cards.filter({ hasText: 'OLD-002' })).toContainText('Rechtsträger: Autohaus Zwei GmbH')
    const scroll = await page.evaluate(() => ({ width: document.body.scrollWidth, client: document.body.clientWidth }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    await testInfo.attach('legacy-open-items-two-entities-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

    const select = page.getByRole('combobox', { name: deFinance.legacyOpenItems.legalEntityFilter })
    await expect.poll(async () => Math.round((await select.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await select.click()
    await page.getByRole('option', { name: 'Autohaus Zwei GmbH' }).click()
    await expect(page).toHaveURL(new RegExp(`legalEntityId=${ENTITY_TWO}`))
    await expect(cards).toHaveCount(1)
    await expect(totals).toHaveCount(1)
    expect(errors).toEqual([])
  })

  test('WHEN the legal entities have different dates THEN the customer badge names the oldest one', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await ensureDefaultScopeContextHandshake(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
      route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Jane', last_name: 'Smith' }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/finance/legacy-open-items/customers/${CUSTOMER_ID}/summary`), (route) =>
      route.fulfill({
        json: { customer_id: CUSTOMER_ID, as_of: '2026-11-29', mixed_as_of: true, currency: 'EUR', count: 2, overdue_count: 1, net_open_amount: '58.00' },
      }),
    )
    await page.goto(`/customers/${CUSTOMER_ID}`)
    const detail = '2 Posten, davon 1 überfällig, ältester Stand 29. Nov. 2026'
    const badge = page.getByTestId('legacy-open-items-badge')
    await expect(badge).toHaveAttribute('title', detail)
    await expect(page.getByTestId('legacy-open-items-badge-detail')).toHaveText(detail)
    const oldest = page.getByTestId('legacy-open-items-badge-oldest')
    await expect(oldest).toHaveText('Ältester Stand: 29. Nov. 2026')
    await expect(oldest).toBeVisible()
    // One line, fully on screen.
    await expect(oldest).toBeInViewport({ ratio: 1 })
    await expect.poll(async () => Math.round((await oldest.boundingBox())?.height ?? 0)).toBeLessThan(24)
    await attach(page, testInfo, 'legacy-open-items-badge-oldest-date-de-375')
  })
})

test.describe('Legacy open items: whom to call first (AUT-2983)', () => {
  const T = deFinance.legacyOpenItems
  // Fixed past dates, only shown and ordered by the mock; never compared with today.
  const dueFor = (days: number) => new Date(Date.UTC(2026, 10, 1) - days * 86_400_000).toISOString().slice(0, 10)
  const invoice = (docNo: string, remaining: string, days: number) => ({
    ...ITEMS[0],
    id: docNo,
    doc_no: docNo,
    original_amount: remaining,
    remaining_amount: remaining,
    days_overdue: days,
    due_date: dueFor(days),
    next_due_date: dueFor(days),
  })
  const DEBTS = [invoice('A-SMALL', '10.00', 3), invoice('A-BIG', '900.00', 45), invoice('A-OLD', '200.00', 300)]
  const docNos = (page: Page) => page.getByTestId('legacy-open-item-row').locator('td:nth-child(3)')

  test('WHEN Rest or Fällig is clicked THEN the list is sorted and the sort survives a reload', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await mockOpenItems(page, DEBTS)
    await page.goto('/finance/legacy-open-items')
    await page.getByRole('button', { name: T.columns.remaining }).click()
    await expect(page).toHaveURL(/sort=remaining&dir=desc/)
    await expect(docNos(page)).toHaveText(['A-BIG', 'A-OLD', 'A-SMALL'])
    await attach(page, testInfo, 'legacy-open-items-sorted-remaining-de-1280')
    await page.reload()
    await expect(docNos(page)).toHaveText(['A-BIG', 'A-OLD', 'A-SMALL'])

    await page.getByRole('button', { name: T.columns.dueDate, exact: true }).click()
    await expect(page).toHaveURL(/sort=dueDate&dir=asc/)
    await expect(docNos(page)).toHaveText(['A-OLD', 'A-BIG', 'A-SMALL'])
    await expect(page.getByRole('columnheader', { name: T.columns.dueDate })).toHaveAttribute('aria-sort', 'ascending')
    await expect(page.getByTestId('legacy-open-item-row').first()).toContainText('Überfällig seit 300 Tagen')
    await attach(page, testInfo, 'legacy-open-items-sorted-due-days-overdue-de-1280')

    const exported = page.waitForRequest((request) => request.url().includes('/export?') && request.url().includes('sort=dueDate&direction=asc'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/legacy-open-items/export'), (route) =>
      route.fulfill({ status: 200, contentType: 'text/csv', body: 'doc_no\n' }),
    )
    await page.getByRole('button', { name: T.export }).click()
    await exported
    expect(errors).toEqual([])
  })

  test('WHEN an age group is chosen THEN only its items show; an empty group says so and can be removed', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await mockOpenItems(page, DEBTS)
    await page.goto('/finance/legacy-open-items')
    await expect(page.getByTestId('legacy-open-items-overdue-total')).toContainText('1.110,00')
    await page.getByTestId('legacy-open-items-age-DAYS_31_60').click()
    await expect(page).toHaveURL(/bucket=DAYS_31_60/)
    await expect(docNos(page)).toHaveText(['A-BIG'])
    await expect(page.getByTestId('legacy-open-items-age-DAYS_31_60')).toHaveAttribute('aria-pressed', 'true')
    await attach(page, testInfo, 'legacy-open-items-age-filter-de-1280')

    await page.getByTestId('legacy-open-items-age-DAYS_61_90').click()
    await expect(page.getByText(T.empty)).toBeVisible()
    await attach(page, testInfo, 'legacy-open-items-age-filter-empty-de-1280')
    await page.getByTestId('legacy-open-items-age-DAYS_61_90').click()
    await expect(docNos(page)).toHaveCount(3)
    expect(errors).toEqual([])
  })

  test('WHEN used at 375px THEN cards show days overdue, sorting and page jumps have 44px targets', async ({ page }, testInfo) => {
    const errors = watchErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockOpenItems(page, DEBTS, 200, 1)
    await page.goto('/finance/legacy-open-items')
    const sort = page.getByRole('combobox', { name: T.sort.label })
    await sort.click()
    await page.getByRole('option', { name: T.sort.remainingDesc }).click()
    await expect(page.getByTestId('legacy-open-item-card')).toContainText('A-BIG')
    await expect(page.getByTestId('legacy-open-item-card')).toContainText('Überfällig seit 45 Tagen')
    await attach(page, testInfo, 'legacy-open-items-sorted-card-days-overdue-de-375')

    const last = page.getByRole('button', { name: T.lastPage })
    for (const target of [sort, last, page.getByTestId('legacy-open-items-age-DAYS_1_30')]) {
      await expect.poll(async () => Math.round((await target.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    }
    await last.click()
    await expect(page.getByTestId('legacy-open-items-page')).toHaveText('Seite 3 von 3')
    await expect(page.getByTestId('legacy-open-item-card')).toContainText('A-SMALL')
    const width = await page.evaluate(() => [document.body.scrollWidth, document.body.clientWidth])
    expect(width[0]).toBeLessThanOrEqual(width[1] + 1)
    await last.scrollIntoViewIfNeeded()
    // The four page buttons stay on one line.
    const first = page.getByRole('button', { name: T.firstPage })
    await expect(async () => {
      const [firstBox, lastBox] = [await first.boundingBox(), await last.boundingBox()]
      expect(Math.round(lastBox?.y ?? -1)).toBe(Math.round(firstBox?.y ?? -2))
    }).toPass()
    await attach(page, testInfo, 'legacy-open-items-last-page-de-375')
    await page.getByRole('button', { name: T.firstPage }).click()
    await expect(page.getByTestId('legacy-open-items-page')).toHaveText('Seite 1 von 3')
    expect(errors).toEqual([])
  })
})
