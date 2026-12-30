import { test, expect, type Page } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder } from './utils/mock-factories'
import { elementsPastTheScreen, pageOverflow } from './utils/phone-layout'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { RecordPagePOM } from './pom/RecordPagePOM'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import enCommon from '../../../locales/en/common.json' with { type: 'json' }
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

const SIZES = [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
] as const
const LOCALES = [
  { language: 'de', sales: deSales, documents: deCommon.recordPage.documents },
  { language: 'en', sales: enSales, documents: enCommon.recordPage.documents },
] as const

const ORDER_ID = 'so-barcode'
const SCANNER_NUMBER = 'S:SO-2026-1001'

async function setSession(page: Page, language: 'de' | 'en') {
  await page.addInitScript((lang) => {
    window.localStorage.setItem('acp:ui-language', lang)
    window.localStorage.setItem('e2e-active-role', 'SALES')
  }, language)
}

async function mockOrder(
  page: Page,
  items: unknown[] = [],
) {
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) =>
    route.fulfill({
      json: {
        ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-1001', status: 'CONFIRMED', total_amount: '30.00' }),
        notes: null,
        items,
        scanner_number: SCANNER_NUMBER,
      },
    }),
  )
}

/** The menu that holds the documents: "Belege", on a phone "⋯". */
async function openDocuments(page: Page, common = deCommon) {
  const isPhone = page.viewportSize()!.width < 640
  await new RecordPagePOM(page).header.getByRole('button', { name: isPhone ? common.peek.moreActions : common.recordPage.documents, exact: true }).click()
}

for (const { name, width, height } of SIZES) {
  for (const { language, sales, documents } of LOCALES) {
    test(`WHEN "${documents}" opens at ${name} px (${language}) THEN the QR code with its S: number is shown and fits`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height })
      await setSession(page, language)
      await mockOrder(page)

      await page.goto(`/sales-orders/${ORDER_ID}`)

      // It is needed now and then, so it takes no room on the page (AUT-4741).
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const card = page.getByTestId('sales-order-barcode')
      await expect(card).toHaveCount(0)
      await openDocuments(page, language === 'de' ? deCommon : enCommon)
      await expect(card).toBeVisible()
      await expect(card.getByText(sales.orders.detail.scannerCode)).toBeVisible()
      const image = card.getByRole('img', { name: SCANNER_NUMBER })
      await expect(image).toBeVisible()
      await expect(card.getByText(SCANNER_NUMBER, { exact: true }).last()).toBeVisible()
      await expect(image).toHaveAttribute('data-qr-value', SCANNER_NUMBER)
      // Square and large enough for a hand scanner.
      await expect(async () => {
        const box = (await image.boundingBox())!
        expect(Math.round(box.width)).toBeGreaterThanOrEqual(96)
        expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(1)
      }).toPass()
      expect(await pageOverflow(page)).toBe(0)
      expect(await elementsPastTheScreen(page)).toEqual([])

      await testInfo.attach(`sales-order-scanner-barcode-${language}-${name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
}

test('WHEN the pick list is chosen in the print menu at 375 px THEN its PDF downloads', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await setSession(page, 'de')
  await mockOrder(page, [
    {
      id: 'line-1',
      catalog_item_id: null,
      description: 'Bremsbelag vorne',
      quantity: '2',
      unit_price: '15.00',
      total: '30.00',
      tax_rate: '20',
      is_labor: false,
    },
  ])
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}/document/pick-list`), (route) =>
    route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7\n%%EOF' }),
  )

  await page.goto(`/sales-orders/${ORDER_ID}`)
  const recordPage = new RecordPagePOM(page)
  await openDocuments(page)

  const menu = page.getByRole('menu').getByRole('group', { name: deCommon.recordPage.documents })
  await expect(menu.getByRole('menuitem')).toHaveText([
    deSales.orders.detail.print.pickList,
    deSales.orders.detail.print.deliveryNote,
    deSales.orders.detail.print.orderConfirmation,
  ])
  for (const item of await menu.getByRole('menuitem').all()) {
    await expect.poll(async () => Math.round((await item.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  }
  expect(await elementsPastTheScreen(page)).toEqual([])
  await testInfo.attach('sales-order-print-menu-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    recordPage.run('salesOrder.printPickList'),
  ])
  expect(download.suggestedFilename()).toBe('pick-list-SO-2026-1001.pdf')
})
