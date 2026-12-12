import { expect, test, type Page } from '@playwright/test'
import deFinance from '../../../locales/de/finance.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_FINANCE } from './helpers/de-finance'
import { trackFlowErrors } from './helpers/flow-errors'
import { createMockListResponse, createMockPurchaseBill, createMockVendor } from './utils/mock-factories'
import { pageOverflow } from './utils/phone-layout'

/** AUT-1550: purchase bill lines are cards below md, so no field needs horizontal scrolling (synthetic data). */
const VENDOR = createMockVendor({ id: 'vendor-lines-1550', name: 'Teile Beispiel GmbH' })
const WIDTHS = [
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
] as const

const line = (id: string, description: string) => ({
  id,
  purchase_invoice_id: 'bill-lines-1550',
  purchase_order_item_id: null,
  description,
  quantity: '12.00',
  unit_price: '53.00',
  tax_rate: 20,
  tax_code: 'DOMESTIC',
  line_total: '636.00',
})

async function openBill(page: Page, status: 'DRAFT' | 'POSTED', lines: ReturnType<typeof line>[]) {
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const bill = {
    ...createMockPurchaseBill({
      id: 'bill-lines-1550',
      vendor_invoice_number: 'RE-1550',
      vendor: VENDOR,
      status,
      total_amount: '1272.00',
      lines,
    }),
    paid_amount: '0.00',
    open_amount: '1272.00',
    payments: [],
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/purchase-invoices/bill-lines-1550'), (route) =>
    route.fulfill(json(bill)),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}`), (route) => route.fulfill(json(VENDOR)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vendors'), (route) =>
    route.fulfill(json(createMockListResponse([VENDOR]))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vendors/${VENDOR.id}/unbilled-receipts`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await new AutoCorePage(page, DE_FINANCE.purchaseBills.list.create).navigate('/purchase-bills/bill-lines-1550')
}

/** Scroll overflow of the closest scroll container around the element (0 = nothing hidden). */
const hiddenWidth = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel)
    const box = el?.closest<HTMLElement>('[role="region"]')
    return box ? box.scrollWidth - box.clientWidth : -1
  }, selector)

test.describe('Purchase bill lines without horizontal scrolling (AUT-1550)', () => {
  test.use({ hasTouch: true })

  for (const viewport of WIDTHS) {
    test(`${viewport.width}px DE: draft line fields all visible, touch targets >= 44px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = trackFlowErrors(page)
      await openBill(page, 'DRAFT', [line('l1', 'Bremsscheibe vorne links'), line('l2', 'Bremsbelagsatz')])

      const row = page.getByRole('row').filter({ has: page.locator('input[value="Bremsscheibe vorne links"]') })
      const fields = [
        row.getByRole('textbox', { name: deFinance.columns.description }),
        row.getByRole('spinbutton', { name: deFinance.columns.qty }),
        row.getByRole('spinbutton', { name: deFinance.columns.unitCost }),
        row.getByRole('combobox', { name: deFinance.columns.taxPercent }),
        row.getByRole('combobox', { name: deFinance.columns.taxCode }),
        row.getByRole('button', { name: /entfernen|löschen/i }),
      ]
      for (const field of fields) {
        await expect(field).toBeVisible()
        const box = await field.boundingBox()
        expect(box).not.toBeNull()
        expect(box!.x).toBeGreaterThanOrEqual(0)
        expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width)
        expect(box!.height).toBeGreaterThanOrEqual(44)
        expect(box!.width).toBeGreaterThanOrEqual(44)
      }
      await expect(row.getByText('763,20', { exact: false })).toBeVisible()
      expect(await hiddenWidth(page, 'tbody input')).toBeLessThanOrEqual(0)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await row.scrollIntoViewIfNeeded()
      await testInfo.attach(`bill-lines-draft-cards-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors.consoleErrors).toEqual([])
      expect(errors.failedResponses).toEqual([])
    })

    test(`${viewport.width}px DE: posted detail lines without horizontal scrolling`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const errors = trackFlowErrors(page)
      await openBill(page, 'POSTED', [line('l1', 'Bremsscheibe vorne links'), line('l2', 'Bremsbelagsatz')])

      const cell = page.getByRole('cell', { name: 'Bremsscheibe vorne links' })
      await expect(cell).toBeVisible()
      await cell.scrollIntoViewIfNeeded()
      expect(await hiddenWidth(page, 'tbody td')).toBeLessThanOrEqual(0)
      expect(await pageOverflow(page)).toBeLessThanOrEqual(0)
      await testInfo.attach(`bill-lines-detail-cards-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors.consoleErrors).toEqual([])
    })
  }

  test('1920px DE: wide draft keeps the table with column headers', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1920, height: 1080 })
    await openBill(page, 'DRAFT', [line('l1', 'Bremsscheibe vorne links')])
    await expect(page.getByRole('columnheader', { name: deFinance.columns.lineTotal })).toBeVisible()
    await expect(page.getByRole('columnheader', { name: deFinance.columns.taxPercent })).toBeVisible()
    await testInfo.attach('bill-lines-draft-table-de-1920', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
