import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockSalesOrder } from './utils/mock-factories'
import { elementsPastTheScreen, pageOverflow } from './utils/phone-layout'
import deSales from '../../../locales/de/sales.json' with { type: 'json' }
import enSales from '../../../locales/en/sales.json' with { type: 'json' }

const SIZES = [
  { name: '1280', width: 1280, height: 800 },
  { name: '375', width: 375, height: 812 },
] as const
const LOCALES = [
  { language: 'de', sales: deSales },
  { language: 'en', sales: enSales },
] as const

const ORDER_ID = 'so-barcode'
const SCANNER_NUMBER = 'S:SO-2026-1001'
/** A Code 128 shaped SVG as the API sends it: a viewBox in modules, bars as rects, a quiet zone. */
const BARCODE_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" role="img" viewBox="0 0 120 1" preserveAspectRatio="none" width="192" height="48">' +
  '<rect width="120" height="1" fill="#fff"/><g fill="#000">' +
  Array.from({ length: 24 }, (_, i) => `<rect x="${10 + i * 4}" y="0" width="${(i % 3) + 1}" height="1"/>`).join('') +
  '</g></svg>'

async function setSession(page: Page, language: 'de' | 'en') {
  await page.addInitScript((lang) => {
    window.localStorage.setItem('acp:ui-language', lang)
    window.localStorage.setItem('e2e-active-role', 'SALES')
  }, language)
}

async function mockOrder(
  page: Page,
  barcode: { scanner_number: string; scanner_barcode_svg: string | null },
  items: unknown[] = [],
) {
  await page.route(AutoCorePage.apiRouteMatcher(`/api/sales-orders/${ORDER_ID}`), (route) =>
    route.fulfill({
      json: {
        ...createMockSalesOrder({ id: ORDER_ID, order_number: 'SO-2026-1001', status: 'CONFIRMED', total_amount: '30.00' }),
        notes: null,
        items,
        ...barcode,
      },
    }),
  )
}

for (const { name, width, height } of SIZES) {
  for (const { language, sales } of LOCALES) {
    test(`WHEN the sales order is viewed at ${name} px (${language}) THEN the scanner barcode with its S: number is shown and fits`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height })
      await setSession(page, language)
      await mockOrder(page, { scanner_number: SCANNER_NUMBER, scanner_barcode_svg: BARCODE_SVG })

      await page.goto(`/sales-orders/${ORDER_ID}`)

      const card = page.getByTestId('sales-order-barcode')
      await expect(card).toBeVisible()
      await expect(card.getByText(sales.orders.detail.scannerCode)).toBeVisible()
      const image = card.getByRole('img', { name: SCANNER_NUMBER })
      await expect(image).toBeVisible()
      await expect(card.getByText(SCANNER_NUMBER, { exact: true }).last()).toBeVisible()
      // The bars decoded: the browser rendered the data URL image with its own size, not a broken icon.
      expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0)
      expect(await pageOverflow(page)).toBe(0)
      expect(await elementsPastTheScreen(page)).toEqual([])

      await card.scrollIntoViewIfNeeded()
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
  await mockOrder(page, { scanner_number: SCANNER_NUMBER, scanner_barcode_svg: BARCODE_SVG }, [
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
  await page.getByRole('button', { name: deSales.orders.detail.print.menu, exact: true }).click()

  const menu = page.getByRole('menu')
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
    menu.getByRole('menuitem', { name: deSales.orders.detail.print.pickList }).click(),
  ])
  expect(download.suggestedFilename()).toBe('pick-list-SO-2026-1001.pdf')
})
