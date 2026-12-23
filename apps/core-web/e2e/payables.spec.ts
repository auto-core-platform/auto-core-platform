import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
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

async function mockPage(page: Page, rows = ROWS) {
  await mockCursorList(page, { path: '/api/purchase-invoices', rows, filterRows: serverFilter })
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
