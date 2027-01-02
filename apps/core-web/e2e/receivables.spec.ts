import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import { DE_SHELL } from './helpers/de-shell'
import { collectFlowErrors } from './helpers/flow-errors'
import { AutoCorePage } from './pom/AutoCorePage'
import { InvoicePaymentPOM } from './pom/InvoicePaymentPOM'
import { RecordPagePOM } from './pom/RecordPagePOM'
import { bankSuggestion, bankTransaction, mockBankReconciliationApis } from './pom/bank-reconciliation-mocks'
import { createMockCreditNote, createMockCustomerDetailResponse, createMockInvoiceCreditContext } from './utils/mock-factories'
import {
  E2E_SCOPE_CONTEXT,
  e2eActiveScopeContextDigest,
  ensureDefaultScopeContextHandshake,
  mockScopeContextHandshake,
} from './utils/scope-context-handshake'
import { REALTIME_RESYNC_MIN_INTERVAL_MS } from '../src/features/realtime/resync-interval'

const t = deFinance.receivables
const CUSTOMER_A = '11111111-1111-4111-8111-111111111111'
const CUSTOMER_B = '22222222-2222-4222-8222-222222222222'
const BUCKETS = ['NOT_DUE', 'DAYS_1_30', 'DAYS_31_60', 'DAYS_61_90', 'DAYS_91_PLUS'] as const

type Row = ReturnType<typeof row>

function row(id: string, number: string, customerId: string, customerName: string, bucket: (typeof BUCKETS)[number], outstanding: string, daysOverdue: number) {
  return {
    id,
    invoiceNumber: number,
    status: 'ISSUED',
    invoiceDate: '2026-10-01',
    dueDate: '2026-11-01',
    customerId,
    customerName,
    customerType: 'COMPANY',
    legalEntityId: null,
    legalEntityName: null,
    siteId: null,
    siteName: null,
    currency: 'EUR',
    gross: outstanding,
    credited: '0.00',
    paid: '0.00',
    outstanding,
    daysOverdue,
    bucket,
    lastPaymentDate: null,
    paymentUnderReview: false,
    overpayment: false,
    customerCredit: '0.00',
  }
}

/** Paid 250 and credited 120 of 288: 82,00 paid too much. Not an open item. */
const CREDIT_ROW: Row = {
  ...row('inv-5', 'RE-1005', CUSTOMER_B, 'Beta GmbH', 'NOT_DUE', '0.00', 0),
  gross: '288.00',
  credited: '120.00',
  paid: '250.00',
  overpayment: true,
  customerCredit: '82.00',
}

const ROWS: Row[] = [
  row('inv-1', 'RE-1001', CUSTOMER_A, 'Muster GmbH', 'DAYS_1_30', '700.00', 12),
  row('inv-2', 'RE-1002', CUSTOMER_A, 'Muster GmbH', 'DAYS_91_PLUS', '250.50', 120),
  row('inv-3', 'RE-1003', CUSTOMER_B, 'Beta GmbH', 'NOT_DUE', '1000.00', 0),
  row('inv-4', 'RE-1004', CUSTOMER_B, 'Beta GmbH', 'DAYS_1_30', '49.50', 5),
]

const sum = (rows: Row[]) => rows.reduce((total, item) => total + Number(item.outstanding), 0).toFixed(2)

/** Stand-in for the API search (number, customer name, exact outstanding amount). */
function matchesSearch(item: Row, search: string) {
  const amount = Number(search.replaceAll('.', '').replace(',', '.'))
  return Number(item.outstanding) === amount || `${item.invoiceNumber} ${item.customerName}`.toLowerCase().includes(search.toLowerCase())
}

/** The server's filter: the same rows feed list, summary, customers and CSV. */
function filtered(params: URLSearchParams, withCredit = false) {
  return (withCredit ? [...ROWS, CREDIT_ROW] : ROWS).filter(
    (item) =>
      (params.get('creditOnly') !== 'true' || Number(item.customerCredit) > 0) &&
      (!params.get('bucket') || item.bucket === params.get('bucket')) &&
      (params.get('overdueOnly') !== 'true' || item.daysOverdue > 0) &&
      (!params.get('customerId') || item.customerId === params.get('customerId')) &&
      (!params.get('siteId') || item.siteId === params.get('siteId')) &&
      (!params.get('legalEntityId') || item.legalEntityId === params.get('legalEntityId')) &&
      (!params.get('search') || matchesSearch(item, params.get('search')!)),
  )
}

/** The list and the CSV show credit rows only under the credit filter, like the API. */
const listable = (rows: Row[], params: URLSearchParams) =>
  params.get('creditOnly') === 'true' ? rows : rows.filter((item) => Number(item.customerCredit) === 0)

function summaryOf(all: Row[]) {
  // Credit rows are not open items: they leave the counts and sums and are summed apart.
  const rows = all.filter((item) => Number(item.customerCredit) === 0)
  const credit = all.filter((item) => Number(item.customerCredit) > 0)
  return {
    referenceDate: '2026-12-05',
    totalOutstanding: sum(rows),
    totalOverdue: sum(rows.filter((item) => item.daysOverdue > 0)),
    invoiceCount: rows.length,
    nonEurInvoiceCount: 0,
    totalCustomerCredit: credit.reduce((total, item) => total + Number(item.customerCredit), 0).toFixed(2),
    creditInvoiceCount: credit.length,
    buckets: BUCKETS.map((bucket) => {
      const inBucket = rows.filter((item) => item.bucket === bucket)
      return { bucket, invoiceCount: inBucket.length, outstanding: sum(inBucket) }
    }),
  }
}

function customersOf(rows: Row[]) {
  return [...new Set(rows.map((item) => item.customerId))].map((customerId) => {
    const own = rows.filter((item) => item.customerId === customerId)
    return {
      customerId,
      customerName: own[0].customerName,
      customerType: 'COMPANY',
      openTotal: sum(own),
      overdueTotal: sum(own.filter((item) => item.daysOverdue > 0)),
      oldestDueDate: '2026-11-01',
      invoiceCount: own.length,
      nonEurInvoiceCount: 0,
      buckets: { notDue: '0.00', days1To30: '0.00', days31To60: '0.00', days61To90: '0.00', days91Plus: '0.00' },
      phone: null as string | null,
      email: null as string | null,
      lastContact: null as null | Record<string, unknown>,
    }
  })
}

type Requests = { list: URL[]; summary: URL[]; csv: URL[] }

async function mockReceivables(
  page: Page,
  options: { rows?: Row[]; withCredit?: boolean; failList?: boolean; handshakePost?: () => typeof E2E_SCOPE_CONTEXT } = {},
): Promise<Requests> {
  const requests: Requests = { list: [], summary: [], csv: [] }
  const flags = new Map<string, { kind: string; note: string | null; until: string | null }>()
  if (options.handshakePost) await mockScopeContextHandshake(page, { onPost: options.handshakePost })
  else await ensureDefaultScopeContextHandshake(page)
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  const source = options.rows ?? ROWS
  const ofCustomer = (params: URLSearchParams) =>
    source.filter((item) => !params.get('customerId') || item.customerId === params.get('customerId'))
  const pick = (params: URLSearchParams) =>
    (options.rows ? ofCustomer(params) : filtered(params, options.withCredit))
      .map((item) => ({ ...item, ...(flags.has(item.id) ? { flag: flags.get(item.id) } : {}) }))
      .filter((item) => !params.get('flag') || flags.get(item.id)?.kind === params.get('flag'))
  await page.route('**/api/finance/receivables/*/flag', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2)!
    if (route.request().method() === 'DELETE') {
      flags.delete(id)
      return route.fulfill({ status: 204 })
    }
    flags.set(id, route.request().postDataJSON())
    return route.fulfill(json(flags.get(id)))
  })
  const page_ = (data: unknown[], url: URL, total?: number) => ({
    data,
    meta: {
      nextCursor: null,
      hasNextPage: false,
      limit: 50,
      scopeContextDigest: e2eActiveScopeContextDigest(page),
      ...(total === undefined ? {} : { totalCount: total }),
    },
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables'), (route) => {
    const url = new URL(route.request().url())
    requests.list.push(url)
    if (options.failList) return route.fulfill(json({}, 500))
    const rows = listable(pick(url.searchParams), url.searchParams)
    const direction = url.searchParams.get('sortDirection') === 'desc' ? -1 : 1
    const sorted = [...rows].sort((a, b) => (Number(a.outstanding) - Number(b.outstanding)) * direction)
    return route.fulfill(json(page_(url.searchParams.get('sortField') ? sorted : rows, url, rows.length)))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/customers'), (route) => {
    const url = new URL(route.request().url())
    return route.fulfill(json(page_(customersOf(pick(url.searchParams)), url)))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) => {
    const url = new URL(route.request().url())
    requests.summary.push(url)
    const rows = pick(url.searchParams)
    const disputed = rows.filter((item) => flags.get(item.id)?.kind === 'COMPLAINT')
    return route.fulfill(json({ ...summaryOf(rows), totalDisputed: sum(disputed) }))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/deposits'), (route) => route.fulfill(json({ items: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/export.csv'), (route) => {
    const url = new URL(route.request().url())
    requests.csv.push(url)
    const lines = listable(pick(url.searchParams), url.searchParams).map((item) => `${item.invoiceNumber};${item.outstanding}`)
    return route.fulfill({
      status: 200,
      contentType: 'text/csv; charset=utf-8',
      headers: { 'Content-Disposition': 'attachment; filename="offene-posten.csv"' },
      body: ['Rechnungsnr.;Offen', ...lines].join('\n'),
    })
  })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  return requests
}

async function setBankFlag(page: Page, enabled: boolean) {
  await page.addInitScript((value) => window.localStorage.setItem('e2e-bank-reconciliation-enabled', value), String(enabled))
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const heading = (page: Page) => page.getByRole('heading', { level: 1, name: t.title })

test.describe('Receivables page (AUT-1076)', () => {
  test('a clicked bucket filters the list and its sum equals the header figure', async ({ page }, testInfo) => {
    const requests = await mockReceivables(page)
    await page.goto('/finance/receivables')
    await expect(heading(page)).toBeVisible()
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('2.000,00')
    await attach(page, testInfo, 'receivables-list-de-1280')

    await page.getByTestId('receivables-bucket-DAYS_1_30').click()
    await expect(page).toHaveURL(/bucket=DAYS_1_30/)
    await expect(page.getByText('RE-1003')).toHaveCount(0)
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    await expect(page.getByText('RE-1004').first()).toBeVisible()
    // 700,00 + 49,50: the header is the summary's figure for the same filter.
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('749,50')
    await page.mouse.move(0, 0)
    await expect(page.getByTestId('receivables-bucket-DAYS_1_30')).toHaveAttribute('aria-pressed', 'true')
    expect(requests.summary.at(-1)?.searchParams.get('bucket')).toBe('DAYS_1_30')
    await attach(page, testInfo, 'receivables-bucket-filter-de-1280')
  })

  test('filter and sort live in the URL and reopen the same list', async ({ page }, testInfo) => {
    const requests = await mockReceivables(page)
    await page.goto('/finance/receivables')
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    await page.getByRole('button', { name: t.filters.overdueOnly }).click()
    await expect(page).toHaveURL(/overdueOnly=true/)
    await expect(page.getByText('RE-1003')).toHaveCount(0)
    await page.getByRole('button', { name: t.columns.outstanding, exact: true }).click()
    await expect(page).toHaveURL(/sortField=outstanding/)

    const url = page.url()
    await page.goto('about:blank')
    await page.goto(url)
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    await expect(page.getByText('RE-1003')).toHaveCount(0)
    await expect(page.getByRole('button', { name: t.filters.overdueOnly })).toHaveAttribute('aria-pressed', 'true')
    const last = requests.list.at(-1)
    expect(last?.searchParams.get('overdueOnly')).toBe('true')
    expect(last?.searchParams.get('sortField')).toBe('outstanding')
    await attach(page, testInfo, 'receivables-url-filter-sort-de-1280')
  })

  test('a scope switch clears the list', async ({ page }, testInfo) => {
    let handshakes = 0
    await mockReceivables(page, {
      handshakePost: () => {
        handshakes += 1
        return handshakes === 1
          ? E2E_SCOPE_CONTEXT
          : { scopeContext: 'e2e-scope-context-token-v2', scopeContextDigest: 'e2e-scope-context-digest-v2', continuityDigest: 'e2e-continuity' }
      },
    })
    await page.goto('/finance/receivables')
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    await page.waitForTimeout(REALTIME_RESYNC_MIN_INTERVAL_MS + 500)
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect.poll(() => handshakes).toBeGreaterThanOrEqual(2)
    await expect(page.getByText('RE-1001')).toHaveCount(0)
    await attach(page, testInfo, 'receivables-tenant-switch-de-1280')
  })

  test('WHEN an invoice is partly paid THEN the phone list shows the invoice amount under the open amount', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    const partlyPaid = { ...row('inv-9', 'RE-1009', CUSTOMER_A, 'Muster GmbH', 'DAYS_1_30', '700.00', 12), gross: '1200.00', paid: '500.00' }
    await mockReceivables(page, { rows: [partlyPaid] })
    await page.goto('/finance/receivables')
    const ofGross = page.getByTestId('receivable-of-gross')
    await ofGross.scrollIntoViewIfNeeded()
    await expect(ofGross).toContainText('1.200,00')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await attach(page, testInfo, 'receivables-partial-payment-de-375')
    expect(errors).toEqual([])
  })

  test('the CSV download carries the active filter', async ({ page }, testInfo) => {
    const requests = await mockReceivables(page)
    await page.goto('/finance/receivables?bucket=DAYS_1_30')
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: t.export }).click()
    expect((await download).suggestedFilename()).toBe('offene-posten.csv')
    expect(requests.csv).toHaveLength(1)
    expect(requests.csv[0].searchParams.get('bucket')).toBe('DAYS_1_30')
    await attach(page, testInfo, 'receivables-csv-de-1280')
  })

  test('shows the bank link with the flag on', async ({ page }, testInfo) => {
    await setBankFlag(page, true)
    await mockReceivables(page)
    await page.goto('/finance/receivables')
    await expect(page.getByRole('link', { name: t.bankLink })).toHaveAttribute('href', '/finance/bank-reconciliation')
    await attach(page, testInfo, 'receivables-bank-flag-on-de-1280')
  })

  test('WHEN only Graz is shown THEN the sum equals the API figure for that site', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 })
    const errors = collectFlowErrors(page)
    const vienna = { id: '33333333-3333-4333-8333-333333333333', code: 'W', name: 'Wien', legalEntityId: '44444444-4444-4444-8444-444444444444', legalEntityName: 'Auto Wien GmbH' }
    const graz = { id: '55555555-5555-4555-8555-555555555555', code: 'G', name: 'Graz', legalEntityId: '66666666-6666-4666-8666-666666666666', legalEntityName: 'Auto Graz GmbH' }
    const rows = ROWS.map((item, index) => {
      const site = index === 0 ? graz : vienna
      return { ...item, siteId: site.id, siteName: site.name, legalEntityId: site.legalEntityId, legalEntityName: site.legalEntityName }
    })
    const requests = await mockReceivables(page, { rows })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [vienna, graz] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/summary'), (route) => {
      const url = new URL(route.request().url())
      requests.summary.push(url)
      const siteId = url.searchParams.get('siteId')
      return route.fulfill({ json: summaryOf(rows.filter((item) => !siteId || item.siteId === siteId)) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables'), (route) => {
      const siteId = new URL(route.request().url()).searchParams.get('siteId')
      const data = rows.filter((item) => !siteId || item.siteId === siteId)
      const meta = { nextCursor: null, hasNextPage: false, limit: 50, totalCount: data.length, scopeContextDigest: e2eActiveScopeContextDigest(page) }
      return route.fulfill({ json: { data, meta } })
    })
    await page.goto('/finance/receivables')
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('2.000,00')

    const filter = page.getByRole('combobox', { name: t.filters.site })
    await expect.poll(async () => Math.round((await filter.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await expect(page.getByRole('combobox', { name: t.filters.company })).toBeVisible()
    await filter.click()
    await page.getByRole('option', { name: graz.name }).click()

    await expect(page).toHaveURL(new RegExp(`siteId=${graz.id}`))
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('700,00')
    await expect(page.getByText('RE-1003')).toHaveCount(0)
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    expect(requests.summary.at(-1)?.searchParams.get('siteId')).toBe(graz.id)
    const scroll = await page.evaluate(() => ({ width: document.body.scrollWidth, client: document.body.clientWidth }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    expect(errors).toEqual([])
    await page.getByText('RE-1001').first().scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'receivables-site-filter-de-375')
  })

  test('the customers tab lists customers and opens that customer\'s invoices', async ({ page }, testInfo) => {
    await mockReceivables(page)
    await page.goto('/finance/receivables')
    await page.getByRole('tab', { name: t.tabs.customers }).click()
    await expect(page).toHaveURL(/tab=customers/)
    await expect(page.getByText('Beta GmbH').first()).toBeVisible()
    await attach(page, testInfo, 'receivables-customers-tab-de-1280')
    await page.getByRole('row').filter({ hasText: 'Beta GmbH' }).getByText('2', { exact: true }).click()
    await expect(page).toHaveURL(new RegExp(`customerId=${CUSTOMER_B}`))
    await expect(page).not.toHaveURL(/tab=customers/)
    await expect(page.getByText('RE-1003').first()).toBeVisible()
    await expect(page.getByText('RE-1001')).toHaveCount(0)
  })

  test('WHEN three customers are called THEN each row keeps the contact and the due filter shows who is left', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    const names = ['Muster GmbH', 'Beta GmbH', 'Gamma GmbH']
    const ids = [CUSTOMER_A, CUSTOMER_B, '33333333-3333-4333-8333-333333333333']
    const rows = ids.map((id, index) => row(`inv-${index}`, `RE-200${index}`, id, names[index], 'DAYS_1_30', '100.00', 5))
    await mockReceivables(page, { rows })
    const contacts = new Map<string, Record<string, unknown>>()
    // A fixed browser clock: the dialog and the mock then agree on "today" at any time of day.
    const today = '2026-12-07'
    await page.clock.setFixedTime(new Date(`${today}T10:00:00.000Z`))
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/customers'), (route) => {
      const onlyDue = new URL(route.request().url()).searchParams.get('followUpDue') === 'true'
      const data = customersOf(rows)
        .map((item) => ({ ...item, phone: '+43 660 1234567', email: 'buchhaltung@example.com', lastContact: contacts.get(item.customerId) ?? null }))
        .filter((item) => !onlyDue || item.lastContact?.followUpOn === today)
      return route.fulfill({
        json: { data, meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: e2eActiveScopeContextDigest(page) } },
      })
    })
    await page.route(/\/api\/finance\/receivables\/customers\/[^/]+\/contacts$/, (route) => {
      const customerId = new URL(route.request().url()).pathname.split('/').at(-2)!
      const body = route.request().postDataJSON() as { outcome: string; note?: string; followUpOn?: string }
      contacts.set(customerId, {
        outcome: body.outcome,
        note: body.note ?? null,
        followUpOn: body.followUpOn ?? null,
        createdAt: `${today}T10:00:00.000Z`,
        actorName: 'Anna Huber',
      })
      return route.fulfill({ status: 201, json: contacts.get(customerId) })
    })
    await page.goto('/finance/receivables?tab=customers')

    const card = (name: string) => page.getByRole('listitem').filter({ hasText: name })
    await expect(card(names[0]).getByRole('link', { name: '+43 660 1234567' })).toHaveAttribute('href', 'tel:+436601234567')
    await expect(card(names[0]).getByRole('link', { name: 'buchhaltung@example.com' })).toHaveAttribute('href', 'mailto:buchhaltung@example.com')

    for (const [index, name] of names.entries()) {
      await card(name).getByRole('button', { name: t.contact.record }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox').click()
      await page.getByRole('option', { name: t.contact.outcomes.PAYMENT_PROMISED }).click()
      await dialog.getByRole('textbox', { name: t.contact.note }).fill(`Notiz ${name}`)
      // Only the first one is due today; the others are next week.
      if (index === 0) {
        const [year, month, day] = today.split('-')
        await dialog.getByRole('textbox', { name: t.contact.followUpOn }).fill(`${day}.${month}.${year}`)
        await attach(page, testInfo, 'receivables-contact-dialog-de-375')
      } else {
        await dialog.getByTestId('collection-follow-up-week').click()
      }
      await dialog.getByRole('button', { name: deCommon.actions.save }).click()
      await expect(dialog).toBeHidden()
      await expect(card(name).getByText(`Notiz ${name}`)).toBeVisible()
    }

    await page.getByRole('button', { name: t.filters.followUpDue }).click()
    await expect(page).toHaveURL(/followUpDue=true/)
    await expect(card(names[1])).toHaveCount(0)
    await expect(card(names[2])).toHaveCount(0)
    await expect(card(names[0])).toBeVisible()
    const scroll = await page.evaluate(() => ({ width: document.body.scrollWidth, client: document.body.clientWidth }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    await card(names[0]).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'receivables-follow-up-due-de-375')
    expect(errors, 'console errors and failed API responses').toEqual([])
  })

  test('WHEN one payment is recorded for three invoices of a customer THEN each balance drops by its share', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    const rows: Row[] = [
      row('inv-6', 'RE-2001', CUSTOMER_A, 'Muster GmbH', 'DAYS_91_PLUS', '300.00', 120),
      row('inv-7', 'RE-2002', CUSTOMER_A, 'Muster GmbH', 'DAYS_31_60', '200.00', 40),
      row('inv-8', 'RE-2003', CUSTOMER_A, 'Muster GmbH', 'DAYS_1_30', '100.00', 10),
    ]
    await mockReceivables(page, { rows })
    const bodies: Array<{ amount: string; allocations: Array<{ invoiceId: string; amount: string }> }> = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_A}/transfer-payments/candidates`), (route) =>
      route.fulfill({
        json: {
          items: rows.map((item) => ({ invoiceId: item.id, invoiceNumber: item.invoiceNumber, dueDate: item.dueDate, outstanding: item.outstanding })),
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_A}/transfer-payments`), (route) => {
      const body = route.request().postDataJSON() as (typeof bodies)[number]
      bodies.push(body)
      // The stand-in books the shares; like the API, its list then holds only what is still open.
      for (const share of body.allocations) {
        const index = rows.findIndex((candidate) => candidate.id === share.invoiceId)
        const rest = Number(rows[index].outstanding) - Number(share.amount)
        if (rest > 0) rows[index].outstanding = rest.toFixed(2)
        else rows.splice(index, 1)
      }
      return route.fulfill({ status: 201, json: { invoiceIds: body.allocations.map((share) => share.invoiceId) } })
    })

    await page.goto(`/finance/receivables?customerId=${CUSTOMER_A}`)
    await expect(page.getByText('RE-2001').first()).toBeVisible()
    await page.getByRole('button', { name: t.customerPayment.action }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox', { name: deFinance.settlement.transfer.amount }).fill('550,00')
    await dialog.getByRole('textbox', { name: deFinance.settlement.transfer.reference, exact: false }).fill('Sammelzahlung')
    await expect(dialog.getByRole('textbox', { name: /RE-2001/ })).toHaveValue('300,00')
    await expect(dialog.getByRole('textbox', { name: /RE-2002/ })).toHaveValue('200,00')
    await expect(dialog.getByRole('textbox', { name: /RE-2003/ })).toHaveValue('50,00')
    const submit = dialog.getByRole('button', { name: deFinance.settlement.transfer.submit })
    await expect.poll(async () => Math.round((await submit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    const scroll = await dialog.evaluate((element) => ({ width: element.scrollWidth, client: element.clientWidth }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
    await attach(page, testInfo, 'receivables-customer-payment-dialog-de-375')

    await submit.click()
    await expect(dialog).toBeHidden()
    expect(bodies).toHaveLength(1)
    expect(bodies[0].amount).toBe('550.00')
    // THEN the two oldest are paid and gone, and the third keeps 50,00.
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('50,00')
    await expect(page.getByText('RE-2001')).toHaveCount(0)
    await expect(page.getByText('RE-2002')).toHaveCount(0)
    await expect(page.getByText('RE-2003').first()).toBeVisible()
    await page.getByText('RE-2003').first().scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await attach(page, testInfo, 'receivables-customer-payment-booked-de-375')
  })

  test('downloads the statement of a customer from the customers tab on a phone', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockReceivables(page)
    const statements = `/api/finance/receivables/customers/${CUSTOMER_A}`
    await page.route(AutoCorePage.apiRouteMatcher(`${statements}/statements`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ statements: [{ legalEntityId: 'le-1', legalEntityName: 'Werkstatt GmbH', filename: 'Kontoauszug-Werkstatt.pdf' }] }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`${statements}/statement.pdf`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.7' }),
    )
    const errors = collectFlowErrors(page)
    await page.goto('/finance/receivables?tab=customers')
    const button = page.getByRole('row').or(page.getByRole('listitem')).filter({ hasText: 'Muster GmbH' }).getByRole('button', { name: t.statement.action })
    const download = page.waitForEvent('download')
    await button.first().click()
    expect((await download).suggestedFilename()).toBe('Kontoauszug-Werkstatt.pdf')
    await expect(page).toHaveURL(/tab=customers/)
    await expect.poll(async () => Math.round((await button.first().boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'receivables-customer-statement-de-375')
  })

  test('a member without the permission gets no nav entry and the no-access state', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    const requests = await mockReceivables(page)
    await page.goto('/dashboard')
    await expect(page.locator('a[href="/settings"]')).toBeVisible()
    await expect(page.locator('a[href="/finance/receivables"]')).toHaveCount(0)
    await page.goto('/finance/receivables')
    await expect(page.getByText(deCommon.access.none)).toBeVisible()
    expect(requests.list).toHaveLength(0)
    await attach(page, testInfo, 'receivables-no-access-de-1280')
  })

  test('opens from Cmd+K and offers the CSV export there', async ({ page }, testInfo) => {
    await mockReceivables(page)
    await page.goto('/dashboard')
    // Only the menu entry: the receivables card of the dashboard links to the same page once its figures are there.
    await expect(page.getByRole('navigation', { name: DE_SHELL.mainNavigation }).locator('a[href="/finance/receivables"]')).toBeVisible()
    await page.keyboard.press('Control+k')
    const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
    await input.fill(deNav.modules.receivables)
    await page.getByRole('option', { name: new RegExp(`^${deNav.modules.receivables}`) }).first().click()
    await expect(heading(page)).toBeVisible()
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    await page.keyboard.press('Control+k')
    await page.getByPlaceholder(deNav.globalSearch.placeholder).fill(t.export)
    await expect(page.getByRole('option', { name: new RegExp(t.export) })).toBeVisible()
    await attach(page, testInfo, 'receivables-cmdk-de-1280')
  })

  test('renders no dunning column or action', async ({ page }, testInfo) => {
    await mockReceivables(page)
    await page.goto('/finance/receivables')
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    await expect(page.getByText(/mahn/i)).toHaveCount(0)
    await attach(page, testInfo, 'receivables-no-dunning-de-1280')
  })

  for (const width of [1280, 375]) {
    test(`AUT-2477 a minimum of -5 shows the hint at the field and is not sent at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
      const requests = await mockReceivables(page)
      await page.goto('/finance/receivables')
      await expect(page.getByText('RE-1001').first()).toBeVisible()
      const field = page.getByRole('textbox', { name: t.filters.minOutstanding })
      await field.fill('-5')
      await expect(page.getByRole('alert').filter({ hasText: deFinance.receivables.filters.invalidAmount })).toBeVisible()
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByText(/regular expression/)).toHaveCount(0)
      expect(requests.list.some((request) => request.searchParams.has('minOutstanding'))).toBe(false)
      await attach(page, testInfo, `receivables-min-outstanding-invalid-de-${width}`)
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-2660 shows the customer credit as an amount and keeps it out of the open sums at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
      const requests = await mockReceivables(page, { withCredit: true })
      await page.goto('/finance/receivables')

      // THEN the open list has the four open invoices only: no credit row, and the hit count says 4.
      await expect(page.getByText('RE-1001').first()).toBeVisible()
      await expect(page.getByText('RE-1005')).toHaveCount(0)
      await expect(page.getByTestId('data-table-count')).toContainText('4 Treffer')
      // The open figure is those four rows (700 + 250,50 + 1000 + 49,50); the credit sums apart.
      await expect(page.getByTestId('receivables-total-outstanding')).toContainText('2.000,00')
      await expect(page.getByTestId('receivables-total-credit')).toContainText('82,00')
      // A bucket card (1 invoice) lists exactly that many hits.
      await page.getByTestId('receivables-bucket-NOT_DUE').click()
      await expect(page.getByTestId('data-table-count')).toContainText('1 Treffer')
      await expect(page.getByText('RE-1005')).toHaveCount(0)
      await page.getByTestId('receivables-bucket-NOT_DUE').click()
      await expect(page.getByTestId('data-table-count')).toContainText('4 Treffer')
      const scroll = await page.evaluate(() => ({ width: document.body.scrollWidth, client: document.body.clientWidth }))
      expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
      await page.mouse.move(0, 0)
      await attach(page, testInfo, `receivables-credit-summary-de-${width}`)

      // The own filter "Guthaben" lists the credit row only, as "Guthaben € 82,00" instead of an open 0,00.
      const filter = page.getByRole('button', { name: t.filters.creditOnly })
      expect((await filter.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await filter.click()
      await expect(page).toHaveURL(/creditOnly=true/)
      await expect(page.getByText('RE-1001')).toHaveCount(0)
      await expect(page.getByText('RE-1005').first()).toBeVisible()
      await expect(filter).toHaveAttribute('aria-pressed', 'true')
      expect(requests.list.at(-1)?.searchParams.get('creditOnly')).toBe('true')
      const credit = page.getByTestId('receivable-credit-amount')
      await expect(credit).toHaveCount(1)
      await expect(credit).toContainText(/Guthaben\s+€\s*82,00/)
      await expect(page.getByTestId('data-table-count')).toContainText('1 Treffer')
      await credit.scrollIntoViewIfNeeded()
      await page.mouse.move(0, 0)
      // Capture only once no transition runs, so the pressed button label is final.
      await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
      await attach(page, testInfo, `receivables-credit-row-de-${width}`)
    })
  }

  test('AUT-4209 WHEN an item is marked, filtered and unmarked THEN list and sums follow at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockReceivables(page)
    const errors = collectFlowErrors(page)
    await page.goto('/finance/receivables')
    const add = page.getByRole('button', { name: t.flag.addFor.replace('{{number}}', 'RE-1001') })
    await expect(add).toBeVisible()
    await expect.poll(async () => Math.round((await add.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await add.click()
    const dialog = page.getByRole('dialog', { name: t.flag.title })
    await dialog.getByLabel(t.flag.note).fill('Lackschaden reklamiert')
    await attach(page, testInfo, 'receivables-flag-dialog-de-375')
    await dialog.getByRole('button', { name: t.flag.save }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText('Lackschaden reklamiert')).toBeVisible()
    await expect(page.getByTestId('receivables-total-disputed')).toContainText('700,00')

    await page.getByRole('combobox', { name: t.filters.flag }).click()
    await page.getByRole('option', { name: t.flag.kinds.COMPLAINT }).click()
    await expect(page).toHaveURL(/flag=COMPLAINT/)
    await expect(page.getByText('RE-1003')).toHaveCount(0)
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    const scroll = await page.evaluate(() => ({ width: document.body.scrollWidth, client: document.body.clientWidth }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    await page.getByText('Lackschaden reklamiert').scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'receivables-flag-filtered-de-375')

    await page.getByRole('button', { name: t.flag.editFor.replace('{{number}}', 'RE-1001') }).click()
    await dialog.getByRole('button', { name: t.flag.clear }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.getByText(t.emptyFiltered)).toBeVisible()
    await expect(page.getByTestId('receivables-total-disputed')).toHaveCount(0)
    expect(errors).toEqual([])
  })

  test('is usable at 390px with 44px targets and no horizontal scroll', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockReceivables(page)
    await page.goto('/finance/receivables')
    await expect(page.getByText('RE-1001').first()).toBeVisible()
    const scroll = await page.evaluate(() => ({ width: document.body.scrollWidth, client: document.body.clientWidth }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    for (const locator of [
      page.getByRole('button', { name: t.export }),
      page.getByRole('button', { name: t.filters.overdueOnly }),
      page.getByTestId('receivables-bucket-DAYS_1_30'),
      page.getByRole('tab', { name: t.tabs.customers }),
    ]) {
      expect((await locator.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    }
    await attach(page, testInfo, 'receivables-list-de-390')
    await page.getByTestId('receivables-bucket-DAYS_1_30').click()
    await expect(page.getByText('RE-1003')).toHaveCount(0)
    await page.mouse.move(0, 0)
    await expect(page.getByTestId('receivables-bucket-DAYS_1_30')).toHaveAttribute('aria-pressed', 'true')
    await attach(page, testInfo, 'receivables-bucket-filter-de-390')
  })

  test('WHEN a kept deposit is paid back THEN the dialog asks how the money goes back', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 })
    await mockReceivables(page)
    const kept = {
      id: 'dep-1', vehicleId: 'veh-1', vehicleLabel: '2022 Volvo V60', customerId: 'c-1', customerName: 'Susi Sorglos',
      amount: '2000.00', method: 'CASH', receivedOn: '2026-01-05', receivedByName: 'Anna Huber',
      status: 'CUSTOMER_CREDIT', outsideRegister: true,
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/receivables/deposits'), (route) =>
      route.fulfill({ contentType: 'application/json', body: JSON.stringify({ items: [kept] }) }),
    )
    await page.goto('/finance/receivables')
    const card = page.getByTestId('open-vehicle-deposits')
    await card.locator('summary').click()
    await expect(card.getByText(t.deposits.outsideRegister)).toBeVisible()
    await card.getByRole('button', { name: t.deposits.payBack }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('button', { name: t.deposits.payBack })).toBeDisabled()
    await dialog.getByRole('radio', { name: t.deposits.payBackMethods.CASH }).check()
    await expect(dialog.getByRole('button', { name: t.deposits.payBack })).toBeEnabled()
    await attach(page, testInfo, 'deposit-pay-back-dialog-de-375')
  })

  test('shows the empty and the error state at 390px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockReceivables(page, { rows: [] })
    await page.goto('/finance/receivables')
    await expect(page.getByText(t.empty)).toBeVisible()
    await page.getByText(t.empty).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'receivables-empty-de-390')

    const failing = await page.context().newPage()
    await failing.setViewportSize({ width: 390, height: 844 })
    await mockReceivables(failing, { failList: true })
    await failing.goto('/finance/receivables')
    await expect(failing.getByRole('button', { name: /erneut/i })).toBeVisible()
    await failing.getByRole('button', { name: /erneut/i }).scrollIntoViewIfNeeded()
    await attach(failing, testInfo, 'receivables-error-de-390')
  })

  test('the customer detail shows open and overdue amounts', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_A}`), (route) =>
      route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_A, first_name: 'Jane', last_name: 'Smith' }) }),
    )
    await mockReceivables(page)
    await page.goto(`/customers/${CUSTOMER_A}`)
    const badge = page.getByTestId('receivables-badge')
    await expect(badge).toContainText('950,50')
    await expect(badge).toContainText('davon überfällig')
    await expect(badge).toHaveClass(/bg-destructive/)
    await attach(page, testInfo, 'receivables-customer-badge-de-1280')
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(badge).toBeVisible()
    await attach(page, testInfo, 'receivables-customer-badge-de-390')
  })

  async function mockCustomer(page: Page, role: string, options: Parameters<typeof mockReceivables>[1] = {}) {
    await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
    const requests = await mockReceivables(page, options)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_A}`), (route) =>
      route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_A, first_name: 'Jane', last_name: 'Smith' }) }),
    )
    return requests
  }

  for (const width of [1280, 375]) {
    test(`AUT-2825 the customer badge opens that customer's open items and back returns at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      const errors = collectFlowErrors(page)
      const requests = await mockCustomer(page, 'ACCOUNTING')
      await page.goto(`/customers/${CUSTOMER_A}`)
      const badge = page.getByRole('link', { name: /Offen € 950,50.*Offene Posten anzeigen/ })
      await expect(badge).toBeVisible()
      expect((await badge.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      const scroll = await page.evaluate(() => ({ width: document.body.scrollWidth, client: document.body.clientWidth }))
      expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
      await badge.focus()
      await expect(badge).toBeFocused()
      await attach(page, testInfo, `aut-2825-badge-focused-de-${width}`)

      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(new RegExp(`/finance/receivables\\?customerId=${CUSTOMER_A}$`))
      await expect(page.getByText('RE-1001').first()).toBeVisible()
      await expect(page.getByText('RE-1002').first()).toBeVisible()
      await expect(page.getByText('RE-1003')).toHaveCount(0)
      await expect(page.getByText('RE-1004')).toHaveCount(0)
      await expect(page.getByTestId('receivables-total-outstanding')).toContainText('950,50')
      expect(requests.list.at(-1)?.searchParams.get('customerId')).toBe(CUSTOMER_A)
      await attach(page, testInfo, `aut-2825-open-items-of-customer-de-${width}`)

      await page.goBack()
      await expect(page).toHaveURL(new RegExp(`/customers/${CUSTOMER_A}$`))
      await expect(badge).toBeVisible()
      await attach(page, testInfo, `aut-2825-back-in-customer-de-${width}`)
      // The customer page also reads history endpoints that are not part of this flow and stay unmocked.
      const unmocked = /legacy-documents|legacy-open-items|\/activity|Failed to load resource/
      expect(errors.filter((entry) => !unmocked.test(entry)), 'console errors and failed API responses').toEqual([])
    })
  }

  test('AUT-2825 a role without open-item access gets no badge link', async ({ page }, testInfo) => {
    const requests = await mockCustomer(page, 'SALES')
    await page.goto(`/customers/${CUSTOMER_A}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Jane Smith' })).toBeVisible()
    await expect(page.getByTestId('receivables-badge')).toHaveCount(0)
    await expect(page.locator('a[href^="/finance/receivables"]')).toHaveCount(0)
    expect(requests.summary).toHaveLength(0)
    await attach(page, testInfo, 'aut-2825-no-permission-de-1280')
  })

  test('AUT-2825 a customer without open items gets no badge link', async ({ page }, testInfo) => {
    const requests = await mockCustomer(page, 'ACCOUNTING', { rows: [] })
    await page.goto(`/customers/${CUSTOMER_A}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Jane Smith' })).toBeVisible()
    await expect.poll(() => requests.summary.length).toBeGreaterThan(0)
    await expect(page.getByTestId('receivables-badge')).toHaveCount(0)
    await attach(page, testInfo, 'aut-2825-no-open-items-de-1280')
  })

  test('AUT-4237 WHEN an open item is written off THEN list, sum and aging buckets drop it at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    const rows: Row[] = [
      row('inv-w', 'RE-3001', CUSTOMER_A, 'Muster GmbH', 'DAYS_91_PLUS', '1200.00', 120),
      row('inv-x', 'RE-3002', CUSTOMER_B, 'Beta GmbH', 'DAYS_1_30', '300.00', 10),
    ]
    await mockReceivables(page, { rows })
    let writtenOff = false
    const entry = {
      id: 'w-1', reason: 'INSOLVENCY', amount: '1200.00', net: '1000.00', tax: '200.00', feeAmount: null,
      uncollectibleOn: '2026-12-01', bookedOn: '2026-12-01', reversedOn: null, createdByName: 'Anna Huber', evidenceFileName: 'beschluss.pdf',
    }
    const invoice = () => ({
      id: 'inv-w', status: 'ISSUED', invoice_number: 'RE-3001', date: '2026-08-01T00:00:00.000Z', due_date: '2026-08-15T00:00:00.000Z',
      total_net: '1000.00', total_tax: '200.00', total_gross: '1200.00', paid_amount: '0.00', tax_mode: 'STANDARD',
      outstanding_amount: writtenOff ? '0.00' : '1200.00', payment_state: writtenOff ? 'WRITTEN_OFF' : 'OPEN',
      workshop_order_id: null, sales_order_id: null, items: [], customer_id: CUSTOMER_A,
      customer: { id: CUSTOMER_A, type: 'COMPANY', first_name: '', last_name: '', company_name: 'Muster GmbH', email: null, phone: null },
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/sales/invoices/inv-w'), (route) => route.fulfill({ json: invoice() }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-w/credit-notes'), (route) =>
      route.fulfill({ json: createMockInvoiceCreditContext() }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-w/settlement'), (route) =>
      route.fulfill({
        json: {
          invoiceId: 'inv-w', invoiceStatus: 'ISSUED', payment: null, rksvMode: 'OFF', bankPayments: [],
          outstanding: writtenOff ? '0.00' : '1200.00', badDebtPossible: true, badDebtOpen: writtenOff ? '1200.00' : '0.00', badDebts: writtenOff ? [entry] : [],
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-w/bad-debts/preview'), (route) => {
      const amount = new URL(route.request().url()).searchParams.get('amount')
      return route.fulfill({
        json: {
          maxAmount: '1200.00', feeMaximum: '0.00', country: 'AT', invoiceDate: '2026-08-01', closedThrough: '2026-09-30', marginScheme: false,
          ...(amount ? { net: '1000.00', tax: '200.00' } : {}),
        },
      })
    })
    let sent = 0
    await page.route(AutoCorePage.apiRouteMatcher('/api/invoices/inv-w/bad-debts'), (route) => {
      sent += 1
      writtenOff = true
      // The stand-in books it; like the API, the open items then no longer hold the invoice.
      rows.splice(0, 1)
      return route.fulfill({ json: { invoiceId: 'inv-w', invoiceStatus: 'ISSUED', payment: null } })
    })

    await page.goto('/finance/receivables')
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('1.500,00')
    await page.getByRole('link', { name: 'RE-3001' }).first().click()

    const card = page.getByTestId('invoice-payment-card')
    await card.getByRole('button', { name: deFinance.badDebt.action, exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: deFinance.badDebt.reason }).selectOption('INSOLVENCY')
    await dialog.getByRole('textbox', { name: deFinance.badDebt.date }).fill('01.09.2026')
    await expect(dialog.getByText(deFinance.badDebt.closedMonth)).toBeVisible()
    await expect(dialog.getByTestId('bad-debt-preview')).toContainText('200,00')
    const submit = dialog.getByRole('button', { name: deFinance.badDebt.submit, exact: true })
    await expect(submit).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(deFinance.badDebt.disabled.file)
    await dialog.getByLabel(deFinance.badDebt.evidence).setInputFiles({ name: 'beschluss.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7') })
    await expect(submit).toBeEnabled()
    await expect.poll(async () => Math.round((await submit.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    const scroll = await dialog.evaluate((element) => ({ width: element.scrollWidth, client: element.clientWidth }))
    expect(scroll.width).toBeLessThanOrEqual(scroll.client + 1)
    await dialog.getByTestId('bad-debt-preview').scrollIntoViewIfNeeded()
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
    await attach(page, testInfo, 'receivables-write-off-dialog-de-375')

    await submit.click()
    // A toast that opens under the resting pointer never closes.
    await page.mouse.move(0, 0)
    await expect(dialog).toBeHidden()
    expect(sent).toBe(1)
    await expect(page.getByText(deSales.invoices.paymentState.writtenOff, { exact: true }).first()).toBeVisible()
    const history = card.getByTestId('bad-debt-entry')
    await expect(history).toContainText('1.000,00')
    await history.scrollIntoViewIfNeeded()
    await expect(page.getByText(deFinance.badDebt.recorded)).toBeHidden({ timeout: 10_000 })
    await attach(page, testInfo, 'receivables-write-off-history-de-375')

    await history.getByRole('button', { name: deFinance.badDebt.reverseAction, exact: true }).click()
    await expect(dialog.getByRole('heading', { name: deFinance.badDebt.reverseTitle })).toBeVisible()
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
    await attach(page, testInfo, 'receivables-write-off-reverse-dialog-de-375')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    await page.goBack()
    await expect(page.getByText('RE-3002').first()).toBeVisible()
    await expect(page.getByText('RE-3001')).toHaveCount(0)
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('300,00')
    await expect(page.getByTestId('receivables-bucket-DAYS_91_PLUS')).toContainText('0,00')
    await expect(page.getByTestId('receivables-bucket-DAYS_1_30')).toContainText('300,00')
    await page.getByTestId('receivables-total-outstanding').scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'receivables-write-off-list-de-375')
    expect(errors).toEqual([])
  })
})

test.describe('Receivables are current after a booking (AUT-4203)', () => {
  /** Invoice detail of RE-1001 plus the booking POSTs; every POST moves the figures the receivables mocks answer with. */
  async function mockBooking(page: Page, { rksvMode = 'OFF' } = {}) {
    const item: Row = { ...ROWS[0] }
    await mockReceivables(page, { rows: [item, { ...ROWS[2] }] })
    let payments: unknown[] = []
    let cardPayment: unknown = null
    const settlement = () => ({
      invoiceId: item.id,
      invoiceStatus: 'ISSUED',
      rksvMode,
      outstanding: item.outstanding,
      payment: cardPayment,
      bankPayments: payments,
    })
    const payment = (status: string, reversalReason: string | null) => ({
      id: 'mt1', method: 'BANK_TRANSFER', status, amount: '600.00', currency: 'EUR', bookingDate: '2026-10-02',
      reference: 'Teilzahlung', manual: true, reversalReason,
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/sales/invoices/${item.id}`), (route) =>
      route.fulfill({
        json: {
          id: item.id, status: 'ISSUED', invoice_number: item.invoiceNumber, date: '2026-10-01T00:00:00.000Z',
          due_date: '2026-11-01T00:00:00.000Z', total_net: '583.33', total_tax: '116.67', total_gross: '700.00',
          tax_mode: 'STANDARD', workshop_order_id: null,
          items: [{ id: 'invoice-item-1', description: 'Service', quantity: '1', unit_price: '583.33', tax_rate: '20', line_total: '583.33' }],
          customer: { id: CUSTOMER_A, type: 'BUSINESS', first_name: null, last_name: null, company_name: 'Muster GmbH', email: null, phone: null },
        },
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${item.id}/settlement`), (route) => {
      if (route.request().method() === 'POST') {
        item.outstanding = '100.00'
        cardPayment = {
          id: 'pay-card', idempotencyKey: 'idem-card', status: 'SETTLED', method: 'CARD', amount: '600.00', currency: 'EUR',
          externalReceiptNumber: 'K-4711', externalReceiptDate: '2026-10-02', fiscalReceipts: [],
        }
      }
      return route.fulfill({ json: settlement() })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/invoices/${item.id}/credit-notes`), (route) =>
      route.fulfill({ json: { originalInvoiceId: item.id, coverageStatus: 'NONE', creditedGross: '0.00', remainingGross: '700.00', creditNotes: [] } }),
    )
    await page.route(new RegExp(`/api/invoices/${item.id}/transfer-payments(/mt1/reverse)?$`), (route) => {
      const reversed = route.request().url().endsWith('/reverse')
      item.outstanding = reversed ? '700.00' : '100.00'
      payments = [reversed ? payment('REVERSED', 'Falscher Betrag') : payment('SETTLED', null)]
      return route.fulfill({ status: 201, json: settlement() })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_A}`), (route) =>
      route.fulfill({ json: createMockCustomerDetailResponse({ id: CUSTOMER_A, first_name: 'Jane', last_name: 'Smith' }) }),
    )
    return item
  }

  /** In-app navigation: the query cache survives, unlike with `page.goto`. */
  async function go(page: Page, path: string) {
    await page.evaluate((to) => {
      window.history.pushState({}, '', to)
      window.dispatchEvent(new PopStateEvent('popstate'))
    }, path)
  }

  /** Scrolls the figure to the middle, so phone screenshots show it and no toast covers it. */
  const center = (locator: Locator) => locator.evaluate((element) => element.scrollIntoView({ block: 'center' }))

  async function selectTab(page: Page, name: string) {
    const tab = page.getByRole('tab', { name })
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
    await expect.poll(() => page.evaluate(() => document.getAnimations().length)).toBe(0)
  }

  /** Reads badge, customers tab, list and sum once, so a stale cache would show the old figures afterwards. */
  async function readBeforeBooking(page: Page) {
    await page.goto(`/customers/${CUSTOMER_A}`)
    await expect(page.getByTestId('receivables-badge')).toHaveText('Offen € 700,00 / davon überfällig € 700,00')
    await page.evaluate(() => Object.assign(window, { noReload: true }))
    await go(page, '/finance/receivables?tab=customers')
    await expect(page.getByText('€ 700,00').first()).toBeVisible()
    await page.getByRole('tab', { name: t.tabs.invoices }).click()
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('1.700,00')
  }

  /** The list row of RE-1001, the header sum, the customers tab and back to the invoices tab. */
  async function expectListShows(page: Page, open: string, total: string, shot: (name: string) => Promise<void>, state: string) {
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText(total)
    await expect(page.getByText(open).first()).toBeVisible()
    await center(page.getByText(open).first())
    await shot(`aut-4203-list-after-${state}`)
    await selectTab(page, t.tabs.customers)
    await expect(page.getByText('Muster GmbH').first()).toBeVisible()
    await expect(page.getByText(open).first()).toBeVisible()
    await center(page.getByText(open).first())
    await shot(`aut-4203-customers-tab-after-${state}`)
    await page.getByRole('tab', { name: t.tabs.invoices }).click()
    await expect(page.getByText('RE-1001').first()).toBeVisible()
  }

  for (const width of [1280, 375]) {
    test(`WHEN a transfer is recorded and reversed THEN badge, row, sum and customers tab are current without reload at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 812 })
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
      const errors = collectFlowErrors(page)
      await mockBooking(page)
      const shot = (name: string) => attach(page, testInfo, `${name}-de-${width}`)

      await readBeforeBooking(page)

      await page.getByText('RE-1001').first().click()
      await new InvoicePaymentPOM(page).step('invoice.recordTransfer').click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel(deFinance.settlement.transfer.amount).fill('600,00')
      await dialog.getByLabel(deFinance.settlement.transfer.reference, { exact: true }).fill('Teilzahlung')
      await dialog.getByRole('button', { name: deFinance.settlement.transfer.submit }).click()
      await expect(page.getByTestId('invoice-payment-row')).toBeVisible()
      await page.goBack()
      await expectListShows(page, '€ 100,00', '1.100,00', shot, 'transfer')

      await go(page, `/customers/${CUSTOMER_A}`)
      await expect(page.getByTestId('receivables-badge')).toHaveText('Offen € 100,00 / davon überfällig € 100,00')
      await center(page.getByTestId('receivables-badge'))
      await shot('aut-4203-customer-badge-after-transfer')
      await go(page, '/finance/receivables')

      await page.getByText('RE-1001').first().click()
      await page.getByTestId('reverse-transfer').click()
      await page.getByRole('dialog').getByLabel(deFinance.settlement.transfer.reason).fill('Falscher Betrag')
      await page.getByRole('dialog').getByRole('button', { name: deFinance.settlement.transfer.reverseSubmit }).click()
      await expect(page.getByTestId('invoice-payment-row')).toContainText('Storniert')
      await page.goBack()
      await expectListShows(page, '€ 700,00', '1.700,00', shot, 'reversal')

      await go(page, `/customers/${CUSTOMER_A}`)
      await expect(page.getByTestId('receivables-badge')).toHaveText('Offen € 700,00 / davon überfällig € 700,00')
      await center(page.getByTestId('receivables-badge'))
      await shot('aut-4203-customer-badge-after-reversal')
      expect(await page.evaluate(() => 'noReload' in window)).toBe(true)
      // The customer page also reads history endpoints that are not part of this flow and stay unmocked.
      const unmocked = /legacy-documents|legacy-open-items|\/activity|Failed to load resource/
      expect(errors.filter((entry) => !unmocked.test(entry)), 'console errors and failed API responses').toEqual([])
    })
  }

  type Booking = { slug: string; title: string; rksvMode?: string; book: (page: Page, item: Row) => Promise<void> }

  /** Card payment on the invoice: 600 of 700. */
  const payByCard: Booking['book'] = async (page) => {
    await page.getByText('RE-1001').first().click()
    await page.getByRole('combobox', { name: deFinance.settlement.methodLabel }).click()
    await page.getByRole('option', { name: deFinance.settlement.methodCard }).click()
    await page.getByLabel(deFinance.settlement.transfer.amount).fill('600,00')
    await page.getByLabel(deFinance.settlement.externalReceiptNo).fill('K-4711')
    await new InvoicePaymentPOM(page).record.click()
    await expect(page.getByText(deFinance.settlement.toast.recorded)).toBeVisible()
  }

  /** Confirms a statement line of 600 against RE-1001 on the bank reconciliation page. */
  const confirmBankMatch: Booking['book'] = async (page, item) => {
    const transaction = bankTransaction({ id: 'tx-4203', amount: '600.00', remitter_name: 'Muster GmbH', reference_text: item.invoiceNumber })
    await mockBankReconciliationApis(page, {
      transaction,
      suggestions: [bankSuggestion(item.id, item.invoiceNumber, '600.00')],
      onConfirm: () => {
        item.outstanding = '100.00'
      },
    })
    await go(page, '/finance/bank-reconciliation')
    await page.getByRole('option', { name: /Muster GmbH/ }).click()
    await page.getByRole('button', { name: deFinance.bankReconciliation.actions.confirm }).click()
    await expect(page.locator('[data-sonner-toast]').first()).toBeVisible()
  }

  /** Finalizes a credit note draft of 600 for RE-1001. */
  const finalizeCreditNote: Booking['book'] = async (page, item) => {
    let note = createMockCreditNote({
      id: 'cn-4203', originalInvoiceId: item.id, date: '2026-10-02', totalNet: '500.00', totalTax: '100.00', totalGross: '600.00',
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${note.id}`), (route) => {
      if (route.request().method() === 'PATCH') note = { ...note, version: note.version + 1 }
      return route.fulfill({ json: note })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/credit-notes/${note.id}/finalize`), (route) => {
      item.outstanding = '100.00'
      note = { ...note, status: 'FINALIZED', creditNumber: 'GS-2026-0001', version: note.version + 1 }
      return route.fulfill({ json: note })
    })
    await go(page, `/finance/credit-notes/${note.id}`)
    await new RecordPagePOM(page).run('creditNote.finalize')
    await page.getByRole('alertdialog').getByRole('button', { name: deFinance.creditNotes.detail.finalizeDialog.confirm }).click()
    await expect(page.getByText(deFinance.creditNotes.detail.toast.finalized)).toBeVisible()
  }

  const OTHER_BOOKINGS: Booking[] = [
    { slug: 'card-payment', title: 'a card payment is recorded', rksvMode: 'REQUIRED_EXTERNAL_KASSE', book: payByCard },
    { slug: 'bank-match', title: 'a bank match is confirmed', book: confirmBankMatch },
    { slug: 'credit-note', title: 'a credit note is finalized', book: finalizeCreditNote },
  ]

  for (const { slug, title, rksvMode, book } of OTHER_BOOKINGS) {
    for (const width of [1280, 375]) {
      test(`WHEN ${title} THEN row, sum and customers tab are current without reload at ${width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height: 812 })
        await setBankFlag(page, true)
        const item = await mockBooking(page, { rksvMode })
        await readBeforeBooking(page)

        await book(page, item)
        await go(page, '/finance/receivables')
        await expectListShows(page, '€ 100,00', '1.100,00', (name) => attach(page, testInfo, `${name}-de-${width}`), slug)
        expect(await page.evaluate(() => 'noReload' in window)).toBe(true)
      })
    }
  }
})

test.describe('Receivables search (AUT-2932)', () => {
  const searchBox = (page: Page) => page.getByRole('searchbox', { name: t.filters.search })

  test('WHEN an amount is searched THEN list, sum and CSV show only that invoice', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    const requests = await mockReceivables(page)
    await page.goto('/finance/receivables')
    await expect(page.getByText('RE-1001').first()).toBeVisible()

    await searchBox(page).fill('1.000,00')
    await expect(page).toHaveURL(/search=1\.000%2C00/)
    await expect(page.getByText('RE-1001')).toHaveCount(0)
    await expect(page.getByText('RE-1003').first()).toBeVisible()
    await expect(page.getByTestId('receivables-total-outstanding')).toContainText('1.000,00')
    // The search box and the filter bar's reset are the only controls: the table adds no second one.
    await expect(page.getByRole('button', { name: t.filters.reset })).toHaveCount(1)
    await attach(page, testInfo, 'receivables-search-amount-de-1280')

    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: t.export }).click()
    await download
    expect(requests.csv.at(-1)?.searchParams.get('search')).toBe('1.000,00')
    expect(errors).toEqual([])
  })

  test('WHEN the page is reloaded THEN the customer search is still applied at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    await mockReceivables(page)
    await page.goto('/finance/receivables')
    await searchBox(page).fill('Beta')
    await expect(page).toHaveURL(/search=Beta/)

    await page.reload()
    await expect(searchBox(page)).toHaveValue('Beta')
    await expect(page.getByText('RE-1003').first()).toBeVisible()
    await expect(page.getByText('RE-1001')).toHaveCount(0)
    expect((await searchBox(page).boundingBox())?.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await searchBox(page).scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'receivables-search-reload-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN a paid invoice number is searched THEN the list says nothing matches', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = collectFlowErrors(page)
    await mockReceivables(page)
    await page.goto('/finance/receivables?search=RE-2026-0017')
    await expect(searchBox(page)).toHaveValue('RE-2026-0017')
    const empty = page.getByText(t.emptyFiltered).first()
    await empty.scrollIntoViewIfNeeded()
    await expect(empty).toBeVisible()
    await attach(page, testInfo, 'receivables-search-empty-de-375')
    expect(errors).toEqual([])
  })
})
