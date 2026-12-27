import { readFileSync } from 'node:fs'
import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { e2eCappedCountBody, e2eCursorPageBody, mockCursorList } from './utils/cursor-list-mock'
import { e2eActiveScopeContextDigest } from './utils/scope-context-handshake'
import { mockPurchaseInvoiceSummary } from './utils/purchase-invoice-summary-mock'
import { revealSettled } from './utils/reveal'
import { trackErrors } from './utils/track-errors'
import { createMockPurchaseBill, createMockVendor } from './utils/mock-factories'

/** AUT-1522 / AUT-1540: the list search reaches the API (list and capped count) and the table shows the matches only. */
const SPECIAL = createMockPurchaseBill({
  id: 'pi-special',
  vendor_invoice_number: 'UIA-ER-02',
  vendor: createMockVendor({ id: 'v-special', name: 'Lieferant Eins' }),
})
const OTHER_VENDOR = createMockVendor({ id: 'v-vw', name: 'Volkswagen AG' })
const ROWS = [
  SPECIAL,
  createMockPurchaseBill({ id: 'pi-vw-1', vendor_invoice_number: 'ER-100', vendor: OTHER_VENDOR }),
  createMockPurchaseBill({ id: 'pi-vw-2', vendor_invoice_number: 'ER-101', vendor: OTHER_VENDOR }),
  createMockPurchaseBill({ id: 'pi-3', vendor_invoice_number: 'ER-102', vendor: createMockVendor({ id: 'v-3', name: 'Dritter GmbH' }) }),
  // AUT-1540: posted bills carry an internal number; two vendors use the same vendor number.
  createMockPurchaseBill({ id: 'pi-int-1', invoice_number: 'ER-2026-0001', vendor_invoice_number: 'RE-77', status: 'POSTED', vendor: createMockVendor({ id: 'v-int', name: 'Teile GmbH' }) }),
  createMockPurchaseBill({ id: 'pi-int-2', invoice_number: 'ER-2026-0002', vendor_invoice_number: 'RE-77', status: 'POSTED', vendor: createMockVendor({ id: 'v-int-2', name: 'Andere AG' }) }),
]
const POSTED = ROWS[4]

const rowLocator = (page: Page, width: number) =>
  width < 768 ? page.locator('li[data-table-row="true"]') : page.locator('tr[data-table-row="true"]')

/** AUT-3272: order numbers of billed orders, which the list rows do not carry. */
const ORDER_NUMBERS: Record<string, string> = { 'pi-vw-2': 'PO-2026-0008' }

/** Server stand-in: filters by `search` on internal number, bill number, vendor name and order number, like the API, for list and capped count. */
async function mockSearchingApi(page: Page) {
  const requests = await mockCursorList(page, { path: '/api/purchase-invoices', rows: ROWS })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  await mockPurchaseInvoiceSummary(page)
  const matches = (url: URL) => {
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    return ROWS.filter(
      (row) =>
        !search ||
        (row.invoice_number ?? '').toLowerCase().includes(search) ||
        row.vendor_invoice_number.toLowerCase().includes(search) ||
        row.vendor.name.toLowerCase().includes(search) ||
        (ORDER_NUMBERS[row.id] ?? '').toLowerCase().includes(search),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/capped-count'), async (route) => {
    const url = new URL(route.request().url())
    requests.count.push(url)
    const body = { ...e2eCappedCountBody(matches(url).length), scopeContextDigest: e2eActiveScopeContextDigest(page) }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/purchase-invoices/${POSTED.id}`), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ...POSTED, total_amount: '120.00', paid_amount: '0.00', open_amount: '120.00', payments: [] }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices'), async (route) => {
    const url = new URL(route.request().url())
    requests.list.push(url)
    const body = e2eCursorPageBody(matches(url), { limit: 50 })
    body.meta.scopeContextDigest = e2eActiveScopeContextDigest(page)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  return requests
}

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 375, height: 812 },
]) {
  test.describe(`Eingangsrechnungen search (AUT-1522) at ${viewport.width}px`, () => {
    test.use({ viewport })

    test('bill number search shows only that bill and sends search to list and count', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const requests = await mockSearchingApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills?search=UIA-ER-02')

      await expect(rowLocator(page, viewport.width)).toHaveCount(1)
      await expect(rowLocator(page, viewport.width).first()).toContainText('UIA-ER-02')
      await expect(page.getByTestId('data-table-count')).toHaveText('1 Treffer')
      expect(requests.list.at(-1)?.searchParams.get('search')).toBe('UIA-ER-02')
      expect(requests.count.at(-1)?.searchParams.get('search')).toBe('UIA-ER-02')
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-search-number-de-${viewport.width}`, page)
    })

    if (viewport.width !== 375) {
      test('Strg+K finds a bill by its internal number with vendor and vendor number as subtitle (AUT-1540)', async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const queries: string[] = []
        await mockSearchingApi(page)
        // The palette preloads the workshop resources for its commands.
        await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
        await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => {
          queries.push((route.request().postDataJSON() as { q: string }).q)
          const group = {
            type: 'purchase_invoice',
            results: [{ type: 'purchase_invoice', id: 'pi-int-2', title: 'ER-2026-0002', subtitle: 'Andere AG · RE-77', href: '/purchase-bills/pi-int-2', score: 1 }],
          }
          return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: `${JSON.stringify(group)}\n` })
        })
        await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
        await expect(page.locator('#main-content').getByRole('button', { name: 'Seitenleiste ein- oder ausblenden' })).toBeVisible()
        await page.keyboard.press('ControlOrMeta+k')
        await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('ER-2026-0002')
  
        const option = page.getByRole('option', { name: /ER-2026-0002.*Andere AG · RE-77/ })
        await expect(option).toBeVisible()
        expect(queries).toContain('ER-2026-0002')
        expect(errors).toEqual([])
        await attach(testInfo, `purchase-bills-internal-number-cmdk-de-${viewport.width}`, page)
      })
    }

    test('posted unpaid bill reads "Offen" in list, CSV and detail (AUT-1545)', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockSearchingApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
      const row = rowLocator(page, viewport.width).filter({ hasText: 'ER-2026-0001' })
      const badge = row.getByText('Offen', { exact: true })
      await expect(badge).toBeVisible()
      await expect(row.getByText('Gebucht')).toHaveCount(0)
      // The table scrolls sideways and the phone list is long: bring the badge on screen so the image shows the THEN state.
      // While the page still loads, the cells are replaced once more after the rows show up.
      await revealSettled(badge)
      await expect(badge).toBeInViewport()
      await attach(testInfo, `purchase-bills-status-open-list-de-${viewport.width}`, page)

      if (viewport.width >= 768) {
        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: 'CSV exportieren' }).click()
        const csv = readFileSync(await (await download).path(), 'utf8')
        expect(csv.split(/\r?\n/).find((line) => line.includes('ER-2026-0001'))).toContain('Offen')
      }

      // The phone card also lists labelled dates below the tap target: click the number, not the card centre.
      await row.getByText('ER-2026-0001').first().click()
      await expect(page.getByRole('heading', { name: 'ER-2026-0001' })).toBeVisible()
      await expect(page.getByText('Offen', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('Gebucht')).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-status-open-detail-de-${viewport.width}`, page)
    })

    // The generic table export is on desktop; the phone card list has no CSV button.
    if (viewport.width >= 768) {
      test('CSV export carries the Belegnr. column and the internal numbers (AUT-1540)', async ({ page }) => {
        const errors = trackErrors(page)
        await mockSearchingApi(page)
        await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
        await expect(rowLocator(page, viewport.width)).toHaveCount(ROWS.length)

        const download = page.waitForEvent('download')
        await page.getByRole('button', { name: 'CSV exportieren' }).click()
        const csv = readFileSync(await (await download).path(), 'utf8')
        const [header, ...lines] = csv.split(/\r?\n/).filter(Boolean)
        expect(header).toContain('Belegnr.')
        expect(lines.some((line) => line.includes('ER-2026-0001') && line.includes('RE-77'))).toBe(true)
        expect(lines.some((line) => line.includes('ER-2026-0002'))).toBe(true)
        expect(errors).toEqual([])
      })
    }

    test('no match shows the empty state and the reset restores the list', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockSearchingApi(page)
      await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills?search=gibt-es-nicht')

      await expect(page.getByTestId('data-table-count')).toHaveText('0 Treffer')
      await expect(rowLocator(page, viewport.width)).toHaveCount(0)
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-search-empty-de-${viewport.width}`, page)

      await page.getByRole('button', { name: 'Zurücksetzen', exact: true }).click()
      await expect(rowLocator(page, viewport.width)).toHaveCount(ROWS.length)
      await expect(page.getByTestId('data-table-count')).toHaveText(`${ROWS.length} Treffer`)
      expect(errors).toEqual([])
      await attach(testInfo, `purchase-bills-search-reset-de-${viewport.width}`, page)
    })
  })
}

test.describe('Eingangsrechnungen search by order number (AUT-3272)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN an order number is typed THEN the bill of that order is shown', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const requests = await mockSearchingApi(page)
    await new AutoCorePage(page, 'Eingangsrechnungen').navigate('/purchase-bills')
    await expect(rowLocator(page, 375)).toHaveCount(ROWS.length)

    await page.getByPlaceholder('Filtern…').fill('PO-2026-0008')

    await expect(rowLocator(page, 375)).toHaveCount(1)
    await expect(rowLocator(page, 375).first()).toContainText('ER-101')
    await expect(page.getByTestId('data-table-count')).toHaveText('1 Treffer')
    expect(requests.list.at(-1)?.searchParams.get('search')).toBe('PO-2026-0008')
    expect(errors).toEqual([])
    await attach(testInfo, 'purchase-bills-search-order-number-de-375', page)
  })
})
