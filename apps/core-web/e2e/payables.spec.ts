import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import { readFileSync } from 'node:fs'
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

/** AUT-2587: /finance/payables lists open incoming bills with due date, open amount and Skonto deadline. */

/** Calendar day in Europe/Vienna shifted by `offsetDays` (the app counts days in that zone). */
function viennaDay(offsetDays: number): string {
  const today = formatLocalDateInZone(new Date(), 'Europe/Vienna')
  const date = new Date(`${today}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + offsetDays)
  return date.toISOString().slice(0, 10)
}

const t = deFinance.payables
const vendor = createMockVendor({ id: 'v-pay', name: 'Teile GmbH' })
// The server's open amount (55.55) differs from total - paid on purpose: the page shows the server value only.
const OVERDUE = {
  ...createMockPurchaseBill({ id: 'pay-overdue', vendor_invoice_number: 'ER-OVERDUE', vendor, vendor_id: vendor.id, status: 'POSTED', due_date: viennaDay(-5), skonto_deadline: null }),
  total_amount: '100.00', paid_amount: '40.00', open_amount: '55.55',
}
const SKONTO = {
  ...createMockPurchaseBill({ id: 'pay-skonto', vendor_invoice_number: 'ER-SKONTO', vendor, vendor_id: vendor.id, status: 'POSTED', due_date: viennaDay(20), skonto_deadline: viennaDay(3) }),
  total_amount: '200.00', paid_amount: '0.00', open_amount: '200.00',
}
const ROWS = [OVERDUE, SKONTO]
const due = (id: string, dueIn: number, skontoIn: number | null) => ({
  ...createMockPurchaseBill({ id: `pay-${id}`, vendor_invoice_number: `ER-${id.toUpperCase()}`, vendor, vendor_id: vendor.id, status: 'POSTED', due_date: viennaDay(dueIn), skonto_deadline: skontoIn === null ? null : viennaDay(skontoIn) }),
  total_amount: '100.00', paid_amount: '0.00', open_amount: '100.00',
})
// In the order of the next pay date, as the server sends "pay this week"; `later` is in no filter.
const WEEK_ROWS = [OVERDUE, due('soon', 1, null), SKONTO, due('both', 6, 4), due('later', 30, null)]

/** Narrows rows like the server does: posted only, by due date and Skonto deadline. */
function serverFilter(rows: typeof ROWS, params: URLSearchParams) {
  const filter = params.get('due')
  const today = viennaDay(0)
  const soon = viennaDay(7)
  return rows.filter((row) => {
    if (params.get('status') !== 'POSTED') return false
    if (params.get('vendorId') && row.vendor_id !== params.get('vendorId')) return false
    const dueDay = String(row.due_date).slice(0, 10)
    const skontoDay = row.skonto_deadline == null ? '' : String(row.skonto_deadline).slice(0, 10)
    const matches = {
      overdue: dueDay < today,
      due_soon: dueDay >= today && dueDay <= soon,
      skonto: skontoDay >= today && skontoDay <= soon,
    }
    if (filter === 'pay_week') return Object.values(matches).some(Boolean)
    return filter ? matches[filter as keyof typeof matches] : true
  })
}

/** The server's sums over the same rows the list mock filters, for the vendor asked for (AUT-2767). */
function serverSummary(rows: typeof ROWS, params: URLSearchParams) {
  const inScope = rows.filter((row) => !params.get('vendorId') || row.vendor_id === params.get('vendorId'))
  const today = viennaDay(0)
  const day = (value: unknown) => String(value).slice(0, 10)
  const bucket = (keep: (row: (typeof ROWS)[number]) => boolean) => {
    const kept = inScope.filter(keep)
    return { count: kept.length, amount: kept.reduce((sum, row) => sum + Number(row.open_amount), 0).toFixed(2) }
  }
  return {
    open: bucket(() => true),
    overdue: bucket((row) => day(row.due_date) < today),
    due_soon: bucket((row) => day(row.due_date) >= today && day(row.due_date) <= viennaDay(7)),
    skonto: bucket((row) => row.skonto_deadline != null && day(row.skonto_deadline) >= today && day(row.skonto_deadline) <= viennaDay(7)),
    pay_week: bucket((row) => day(row.due_date) <= viennaDay(7) || (row.skonto_deadline != null && day(row.skonto_deadline) >= today && day(row.skonto_deadline) <= viennaDay(7))),
  }
}

async function mockPage(page: Page, rows = ROWS, summaryStatus = 200) {
  await mockCursorList(page, { path: '/api/purchase-invoices', rows, filterRows: serverFilter })
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/summary'), (route) =>
    route.fulfill({ status: summaryStatus, contentType: 'application/json', body: JSON.stringify(serverSummary(rows, new URL(route.request().url()).searchParams)) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [vendor], total: 1, page: 1, pageSize: 20 }) }),
  )
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

for (const width of [375, 1280]) {
  test.describe(`Verbindlichkeiten (AUT-2587) at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    test('open bills show vendor link, number, due date, server open amount and Skonto deadline', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page)
      await new AutoCorePage(page, t.title).navigate('/finance/payables')

      const rows = rowLocator(page, width)
      await expect(rows).toHaveCount(2)
      const overdue = rows.filter({ hasText: 'ER-OVERDUE' })
      // Phone cards name the vendor as plain text, so a tap near it opens the bill (AUT-2770).
      if (width < 768) {
        await expect(overdue).toContainText('Teile GmbH')
        await expect(overdue.getByRole('link')).toHaveCount(0)
      } else {
        await expect(overdue.getByRole('link', { name: 'Teile GmbH' })).toHaveAttribute('href', '/vendors/v-pay')
      }
      await expect(overdue.getByTestId('payable-open-amount')).toContainText('55,55')
      await expect(rows.filter({ hasText: 'ER-SKONTO' })).toContainText('200,00')
      await expect(rows.filter({ hasText: 'ER-SKONTO' })).toContainText(viennaDay(3).split('-').reverse().join('.'))
      // On phone cards the Skonto deadline needs its own label to tell it from the due date.
      if (width < 768) {
        await expect(rows.filter({ hasText: 'ER-SKONTO' })).toContainText(t.columns.skontoDeadline)
        await expectNoPageScroll(page)
      }
      expect(errors).toEqual([])
      await attach(testInfo, `payables-list-de-${width}`, page)
    })

    test('overdue filter keeps only overdue bills', async ({ page }, testInfo) => {
      await mockPage(page)
      await new AutoCorePage(page, t.title).navigate('/finance/payables')
      await page.getByTestId('payables-filter-overdue').click()
      const rows = rowLocator(page, width)
      await expect(rows).toHaveCount(1)
      await expect(rows).toContainText('ER-OVERDUE')
      await expect(page.getByTestId('payables-filter-overdue')).toHaveAttribute('aria-pressed', 'true')
      await attach(testInfo, `payables-overdue-filter-de-${width}`, page)
    })

    test('Skonto filter keeps only bills whose Skonto ends soon', async ({ page }, testInfo) => {
      await mockPage(page)
      await new AutoCorePage(page, t.title).navigate('/finance/payables')
      await page.getByTestId('payables-filter-skonto').click()
      const rows = rowLocator(page, width)
      await expect(rows).toHaveCount(1)
      await expect(rows).toContainText('ER-SKONTO')
      await attach(testInfo, `payables-skonto-filter-de-${width}`, page)
    })

    test('"pay this week" shows the union of the three filters once each, with reason, and survives reload and back', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page, WEEK_ROWS)
      // The bill opened for the "back" step.
      await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/pay-soon'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...WEEK_ROWS[1], payments: [] }) }),
      )
      await new AutoCorePage(page, t.title).navigate('/finance/payables')
      const rows = rowLocator(page, width)
      const numbers = async () => (await rows.allInnerTexts()).map((text) => /ER-[A-Z]+/.exec(text)![0])

      const union = new Set<string>()
      for (const [filter, count] of [['overdue', 1], ['due_soon', 2], ['skonto', 2]] as const) {
        await page.getByTestId(`payables-filter-${filter}`).click()
        await expect(page).toHaveURL(new RegExp(`filter_due=${filter}`))
        await expect(rows).toHaveCount(count)
        for (const number of await numbers()) union.add(number)
      }

      await page.getByTestId('payables-filter-pay_week').click()
      await expect(page).toHaveURL(/filter_due=pay_week/)
      await expect(rows).toHaveCount(4)
      expect(await numbers()).toEqual(['ER-OVERDUE', 'ER-SOON', 'ER-SKONTO', 'ER-BOTH'])
      expect(new Set(await numbers())).toEqual(union)
      const reasons = page.getByTestId('payable-reason')
      const date = (offset: number) => viennaDay(offset).split('-').reverse().join('.')
      await expect(reasons).toHaveText([
        t.reason.overdue,
        t.reason.due.replace('{{date}}', date(1)),
        t.reason.skonto.replace('{{date}}', date(3)),
        t.reason.skonto.replace('{{date}}', date(4)),
      ])
      if (width < 768) await expectNoPageScroll(page)
      await attach(testInfo, `payables-pay-week-de-${width}`, page)

      await page.reload()
      await expect(page.getByTestId('payables-filter-pay_week')).toHaveAttribute('aria-pressed', 'true')
      await expect(rows).toHaveCount(4)
      await rows.filter({ hasText: 'ER-SOON' }).getByText('ER-SOON').click()
      await expect(page).toHaveURL(/\/purchase-bills\/pay-soon$/)
      await page.goBack()
      await expect(page).toHaveURL(/filter_due=pay_week/)
      await expect(page.getByTestId('payables-filter-pay_week')).toHaveAttribute('aria-pressed', 'true')
      await expect(rows).toHaveCount(4)
      expect(errors).toEqual([])
      await attach(testInfo, `payables-pay-week-after-back-de-${width}`, page)
    })

    test('"pay this week" with nothing to pay shows the empty state', async ({ page }, testInfo) => {
      await mockPage(page, [due('later', 30, null)])
      await new AutoCorePage(page, t.title).navigate('/finance/payables?filter_due=pay_week')
      await expect(page.getByText(t.empty)).toBeVisible()
      await attach(testInfo, `payables-pay-week-empty-de-${width}`, page)
    })

    test('no open bills shows the empty state', async ({ page }, testInfo) => {
      await mockPage(page, [])
      await new AutoCorePage(page, t.title).navigate('/finance/payables')
      await expect(page.getByText(t.empty)).toBeVisible()
      await attach(testInfo, `payables-empty-de-${width}`, page)
    })

    test('a row opens the bill', async ({ page }) => {
      await mockPage(page)
      await new AutoCorePage(page, t.title).navigate('/finance/payables')
      await rowLocator(page, width).filter({ hasText: 'ER-SKONTO' }).getByText('ER-SKONTO').click()
      await expect(page).toHaveURL(/\/purchase-bills\/pay-skonto$/)
    })
  })
}

const summaryLabels = deFinance.purchaseBills.list.summary

const OVERDUE_2 = {
  ...createMockPurchaseBill({ id: 'pay-overdue-2', vendor_invoice_number: 'ER-OVERDUE-2', vendor, vendor_id: vendor.id, status: 'POSTED', due_date: viennaDay(-2), skonto_deadline: null }),
  total_amount: '1000.45', paid_amount: '0.00', open_amount: '1000.45',
}
const SOON = {
  ...createMockPurchaseBill({ id: 'pay-soon', vendor_invoice_number: 'ER-SOON', vendor, vendor_id: vendor.id, status: 'POSTED', due_date: viennaDay(3), skonto_deadline: null }),
  total_amount: '80.00', paid_amount: '0.00', open_amount: '80.00',
}
const SUM_ROWS = [OVERDUE, OVERDUE_2, SOON, SKONTO]

for (const width of [390, 1280]) {
  test.describe(`Verbindlichkeiten sums (AUT-2767) at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } })
    const tile = (page: Page, key: string) => page.getByTestId(`purchase-bill-summary-${key}`)

    async function open(page: Page, path = '/finance/payables') {
      await new AutoCorePage(page, t.title).navigate(path)
    }

    test('open, overdue, due-soon and Skonto sums are visible without sideways scrolling', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page, SUM_ROWS)
      await open(page)

      await expect(tile(page, 'open')).toContainText('1.336,00')
      await expect(tile(page, 'overdue')).toContainText('1.056,00')
      await expect(tile(page, 'due_soon')).toContainText('80,00')
      await expect(tile(page, 'skonto')).toContainText(summaryLabels.skonto)
      await expect(tile(page, 'skonto')).toContainText('200,00')
      await expect.poll(async () => Math.round((await tile(page, 'skonto').boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await attach(testInfo, `payables-sums-de-${width}`, page)
    })

    test('tapping Überfällig filters the list and the match sum equals the sum of the rows', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page, SUM_ROWS)
      await open(page)
      await tile(page, 'overdue').click()

      await expect(tile(page, 'overdue')).toHaveAttribute('aria-pressed', 'true')
      await expect(rowLocator(page, width)).toHaveCount(2)
      const amounts = await page.getByTestId('payable-open-amount').allTextContents()
      const cents = amounts.reduce((sum, text) => sum + Number(text.replace(/\D/g, '')), 0)
      expect(cents).toBe(105600)
      await expect(page.getByTestId('payables-matches')).toContainText('1.056,00')
      await expect(page.getByTestId('payables-matches')).toContainText('2 Rechnungen')
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await attach(testInfo, `payables-sums-overdue-matches-de-${width}`, page)
    })

    test('a vendor filter shows the sum of that vendor', async ({ page }, testInfo) => {
      await mockPage(page, [...SUM_ROWS, { ...SOON, id: 'pay-other', vendor_invoice_number: 'ER-OTHER', vendor_id: 'v-other' }])
      await open(page, `/finance/payables?filter_vendorId=${vendor.id}`)

      await expect(page.getByTestId('payables-matches')).toContainText('1.336,00')
      await expect(tile(page, 'due_soon')).toContainText('80,00')
      await attach(testInfo, `payables-sums-vendor-matches-de-${width}`, page)
    })

    if (width === 375) {
      test('held bills show the reason on the card and have their own sum and filter (AUT-4911)', async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const HELD = {
          ...SKONTO,
          open_amount: '1000.00',
          hold: { reason: 'WRONG_PRICE', note: null, until: null, held_amount: '200.00', payable_amount: '800.00' },
        }
        await mockCursorList(page, {
          path: '/api/purchase-invoices',
          rows: [OVERDUE, HELD],
          filterRows: (rows, params) => rows.filter((row) => params.get('hold') !== 'active' || row.id === HELD.id),
        })
        await mockPurchaseInvoiceSummary(page, { ...serverSummary([OVERDUE, HELD], new URLSearchParams()), held: { count: 1, amount: '200.00' } })
        await open(page)

        await page.getByTestId('payables-held').click()
        const rows = rowLocator(page, width)
        await expect(rows).toHaveCount(1)
        await expect(rows.getByTestId('purchase-bill-hold-mark')).toContainText(deFinance.purchaseBills.hold.reasons.WRONG_PRICE)
        await expect(rows.getByTestId('purchase-bill-payable-rest')).toContainText('800,00')
        await expect(page.getByTestId('payables-held')).toContainText('200,00')
        await expectNoPageScroll(page)
        expect(errors).toEqual([])
        await rows.scrollIntoViewIfNeeded()
        await attach(testInfo, 'payables-held-filter-de-375', page)
      })
    }

    test('failing sums give way to a short message and keep the list', async ({ page }, testInfo) => {
      await mockPage(page, SUM_ROWS, 500)
      await open(page)

      await expect(page.getByText(summaryLabels.loadFailed)).toBeVisible()
      await expect(rowLocator(page, width)).toHaveCount(4)
      await attach(testInfo, `payables-sums-error-de-${width}`, page)
    })

    test('with no open bills every tile shows zero', async ({ page }, testInfo) => {
      await mockPage(page, [])
      await open(page)

      for (const key of ['open', 'overdue', 'due_soon', 'skonto']) await expect(tile(page, key)).toContainText('0,00')
      await expect(page.getByText(t.empty)).toBeVisible()
      await attach(testInfo, `payables-sums-empty-de-${width}`, page)
    })

    test('"Zum Dashboard hinzufügen" adds the filtered payables list', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPage(page, SUM_ROWS)
      const saved: Array<Record<string, unknown>> = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) => {
        const isPost = route.request().method() === 'POST'
        if (isPost) saved.push({ ...route.request().postDataJSON(), createdAt: new Date().toISOString() })
        return route.fulfill({ status: isPost ? 201 : 200, contentType: 'application/json', body: JSON.stringify(isPost ? saved.at(-1) : { data: saved }) })
      })
      await open(page, '/finance/payables?filter_due=overdue')
      // The list writes its default sort into the URL shortly after load; the widget stores that URL.
      await expect(page).toHaveURL(/sortField=due_date/)
      await page.getByRole('button', { name: deCommon.dashboard.addToDashboard }).click()
      const dialog = page.getByRole('dialog')
      const created = page.waitForResponse((response) => response.url().endsWith('/api/dashboard-widgets') && response.request().method() === 'POST')
      await dialog.getByRole('button', { name: deCommon.dashboard.addToDashboard }).click()
      expect((await created).status()).toBe(201)

      expect(saved).toEqual([
        expect.objectContaining({
          sourceKey: 'purchase-bills',
          href: '/purchase-bills?sortField=due_date&sortDirection=asc&filter_due=overdue&filter_status=POSTED',
        }),
      ])
      await expect(dialog).toBeHidden()
      await expect(page.getByText(deCommon.dashboard.widgetAdded)).toBeVisible()
      await expect(page.locator('[data-sonner-toast][data-type="error"]')).toHaveCount(0)
      expect(errors).toEqual([])
      await testInfo.attach(`payables-add-to-dashboard-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    })
  })
}

test.describe('Verbindlichkeiten phone card tap (AUT-2770)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  /** One bill per test with its own number, so every "bill opened" screenshot names the bill that was tapped. */
  const openList = async (page: Page, key: string) => {
    const bill = { ...SKONTO, id: `pay-${key}`, vendor_invoice_number: `ER-${key.toUpperCase()}` }
    await mockPage(page, [bill])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${bill.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(bill) }),
    )
    await new AutoCorePage(page, t.title).navigate('/finance/payables')
    const card = rowLocator(page, 390)
    await expect(card).toContainText(bill.vendor_invoice_number)
    // Taps use viewport coordinates and the sum tiles push the card down (AUT-2767): wait until they are filled, then
    // centre the card so that no part of it lies behind the fixed bottom navigation.
    await expect(page.getByTestId('purchase-bill-summary-open')).toContainText('200,00')
    await card.evaluate((element) => element.scrollIntoView({ block: 'center' }))
    return { card, bill }
  }

  const expectBillOpen = async (page: Page, bill: { id: string; vendor_invoice_number: string }) => {
    await expect(page).toHaveURL(new RegExp(`/purchase-bills/${bill.id}$`))
    await expect(page.getByRole('heading', { level: 1 })).toContainText(bill.vendor_invoice_number)
  }

  for (const percent of [15, 50, 85]) {
    test(`a tap at ${percent}% of the card height opens the bill`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { card, bill } = await openList(page, `tap-${percent}`)
      const box = (await card.boundingBox())!
      await page.touchscreen.tap(box.x + box.width / 2, box.y + (box.height * percent) / 100)
      await expectBillOpen(page, bill)
      expect(errors).toEqual([])
      await attach(testInfo, `payables-card-tap-${percent}-de-390`, page)
    })
  }

  test('a tap on the bill number opens the bill, never the vendor', async ({ page }, testInfo) => {
    const { card, bill } = await openList(page, 'tap-number')
    await attach(testInfo, 'payables-card-vendor-text-de-390', page)
    const number = (await card.getByText(bill.vendor_invoice_number).boundingBox())!
    // The upper edge of the number is where the vendor link used to reach down to.
    await page.touchscreen.tap(number.x + number.width / 2, number.y + 2)
    await expectBillOpen(page, bill)
    await attach(testInfo, 'payables-card-tap-number-de-390', page)
  })
})

test('Cmd+K "Verbindlichkeiten" opens the page', async ({ page }, testInfo) => {
  await mockPage(page)
  await page.goto('/dashboard')
  await expect(page.locator('a[href="/finance/payables"]').first()).toBeVisible()
  await page.keyboard.press('Control+k')
  const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
  await expect(input).toBeVisible()
  await input.fill(deNav.modules.payables)
  await page.getByRole('option', { name: new RegExp(deNav.modules.payables) }).click()
  await expect(page).toHaveURL(/\/finance\/payables$/)
  await expect(page.getByRole('heading', { level: 1, name: t.title })).toBeVisible()
  await attach(testInfo, 'payables-cmdk-de-1280', page)
})

/** A posted bill of 3000 with 2 % Skonto ending `offset` days from today; the amount is the server's. */
function skontoBill(number: string, offset: number) {
  return {
    ...createMockPurchaseBill({ id: `pay-${number}`, vendor_invoice_number: number, vendor, vendor_id: vendor.id, status: 'POSTED', due_date: viennaDay(30), skonto_deadline: viennaDay(offset) }),
    skonto_percent: '2.00',
    skonto_amount: offset < 0 ? null : '60.00',
    total_amount: '3000.00',
    paid_amount: '0.00',
    open_amount: '3000.00',
  }
}

// Default order (by due date) is deliberately not the deadline order; 8 old bills push the list onto a second page.
const DEADLINES = [
  skontoBill('ER-IN-8', 8),
  ...Array.from({ length: 8 }, (_, index) => skontoBill(`ER-OLD-${index + 1}`, -(index + 10))),
  skontoBill('ER-YESTERDAY', -1),
  skontoBill('ER-IN-7', 7),
  skontoBill('ER-TODAY', 0),
]

/** The server's order for `sortBy=skonto_deadline`: running deadlines first (closest first when ascending), then expired. */
function serverSkontoSort(all: typeof DEADLINES, params: URLSearchParams) {
  if (params.get('sortBy') !== 'skonto_deadline') return all
  const today = viennaDay(0)
  const direction = params.get('order') === 'desc' ? -1 : 1
  const byDay = (sign: number) => (a: (typeof all)[number], b: (typeof all)[number]) => sign * String(a.skonto_deadline).localeCompare(String(b.skonto_deadline))
  const running = all.filter((row) => String(row.skonto_deadline) >= today).sort(byDay(direction))
  const expired = all.filter((row) => String(row.skonto_deadline) < today).sort(byDay(-direction))
  return [...running, ...expired]
}

const germanDay = (offset: number) => viennaDay(offset).split('-').reverse().join('.')

for (const width of [375, 1280]) {
  test.describe(`Skonto at stake (AUT-2766) at ${width}px`, () => {
    test.use({ viewport: { width, height: 812 } })

    async function openSorted(page: Page) {
      await mockPage(page)
      // The pointer may rest on a row after the sort click, which prefetches that bill.
      await page.route('**/api/purchase-invoices/pay-*', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(DEADLINES[0]) }),
      )
      const requests = await mockCursorList(page, { path: '/api/purchase-invoices', rows: DEADLINES, filterRows: serverSkontoSort })
      await new AutoCorePage(page, t.title).navigate('/finance/payables')
      const sort = width < 768 ? page.getByTestId('payables-sort-skonto') : page.getByRole('button', { name: t.columns.skontoDeadline, exact: true })
      await sort.click()
      await expect(rowLocator(page, width).first()).toContainText('ER-TODAY')
      return requests
    }

    test('sorting by deadline shows running first with rate and amount, expired grey and named, across pages', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests = await openSorted(page)
      const rows = rowLocator(page, width)
      for (const [index, number] of ['ER-TODAY', 'ER-IN-7', 'ER-IN-8', 'ER-YESTERDAY'].entries()) {
        await expect(rows.nth(index)).toContainText(number)
      }
      const cell = (number: string) => rows.filter({ hasText: number }).getByTestId('payable-skonto')
      // 2 % of the bill's 3000.00
      await expect(cell('ER-TODAY')).toContainText(germanDay(0))
      await expect(cell('ER-TODAY')).toContainText(/2\s%.*=.*60,00/)
      await expect(cell('ER-TODAY')).toContainText(t.skonto.today)
      await expect(cell('ER-IN-7')).toContainText(/2\s%.*=.*60,00/)
      await expect(cell('ER-IN-8')).toContainText(/2\s%.*=.*60,00/)
      await expect(cell('ER-YESTERDAY')).toContainText(t.skonto.expired)
      await expect(cell('ER-YESTERDAY')).not.toContainText('60,00')
      const sent = requests.list.at(-1)!.searchParams
      expect(sent.get('sortBy')).toBe('skonto_deadline')
      expect(sent.get('order')).toBe('asc')
      if (width < 768) await expectNoPageScroll(page)
      await attach(testInfo, `payables-skonto-sorted-de-${width}`, page)

      await page.getByRole('button', { name: deCommon.dataTable.next }).click()
      await expect(rows).toHaveCount(2)
      await expect(cell('ER-OLD-8')).toContainText(t.skonto.expired)
      expect(requests.list.at(-1)!.searchParams.get('page')).toBe('2')
      expect(errors).toEqual([])
      await attach(testInfo, `payables-skonto-sorted-page2-de-${width}`, page)
    })

    if (width >= 768) {
      test('CSV of the sorted list holds every page, with deadline, rate and amount as separate columns', async ({ page }) => {
        await openSorted(page)
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: deCommon.dataTable.exportCsv }).click()
        const csv = readFileSync(await (await download).path(), 'utf8')
        // Spaces inside formatted values may be non-breaking.
        const [header, ...body] = csv.replace(/^\uFEFF/, '').split(/\r?\n/).map((line) => line.replace(/[^\S\r\n]/g, ' ').replace(/"/g, '').split(';'))
        // 12 bills on two pages of 10: the file holds all of them.
        expect(body.filter((row) => row.length > 1)).toHaveLength(DEADLINES.length)
        expect(body.flat()).toContain('ER-OLD-8')
        const valueOf = (title: string) => body[0][header.indexOf(title)]
        expect(valueOf(t.columns.skontoDeadline)).toBe(germanDay(0))
        expect(valueOf(t.columns.skontoRate)).toBe('2 %')
        expect(valueOf(t.columns.skontoAmount)).toBe('60,00')
      })
    }
  })
}
