import { test, expect, type Page } from '@playwright/test'
import { WorkshopPOM } from './pom/WorkshopPOM'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-2527 (QA24-R6): in the task list of a work order the title never overlaps the price, the price stays whole
 * and the page does not scroll sideways at 375, 390 and 1280 px.
 */
const ORDER_ID = 'WS-TASK-TITLE-PRICE-001'
const LONG_TITLE =
  'Hauptuntersuchung-Bremsanlagenüberprüfungsprotokollierung-Vorderachse-Hinterachse-Zusatzarbeiten-Sonderprüfung'
const LINE_ITEMS = [
  { id: 'li-part', type: 'PART', itemNo: 'BRK-P1', description: 'Bremsbelag', qty: 1, unitPrice: 12000 },
  { id: 'li-labor', type: 'LABOR', itemNo: 'BRK-001', description: 'Bremsen wechseln', qty: 1, unitPrice: 345.67, standardAw: 1 },
]
const BIG_AMOUNT = /12\.345,67/

async function openOrderWithLongTitle(page: Page) {
  const workshop = new WorkshopPOM(page)
  await workshop.mockOrderDetails(ORDER_ID, { make: 'Audi', model: 'A4 B9' }, LINE_ITEMS)
  const payload = workshop.orderPayload(ORDER_ID, { make: 'Audi', model: 'A4 B9' }, LINE_ITEMS)
  payload.tasks[0].title = LONG_TITLE
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(payload) }),
  )
  await workshop.gotoOrder(ORDER_ID)
  const row = page.locator('[data-workshop-task-row="true"]').first()
  await expect(row).toBeVisible()
  await row.scrollIntoViewIfNeeded()
  return row
}

for (const viewport of [
  { width: 375, height: 800 },
  { width: 390, height: 844 },
  { width: 1280, height: 900 },
]) {
  test.describe(`Task row title and price (${viewport.width}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('WHEN a long title and a large amount are loaded THEN title and price do not overlap, the price is whole and the page does not scroll sideways', async ({ page }, testInfo) => {
      const row = await openOrderWithLongTitle(page)
      const title = row.getByText(LONG_TITLE, { exact: true })
      const price = row.getByTestId('task-net-TASK-1')
      await expect(title).toBeVisible()
      await expect(price).toHaveText(BIG_AMOUNT)

      const titleBox = (await title.boundingBox())!
      const priceBox = (await price.boundingBox())!
      expect(titleBox.x + titleBox.width).toBeLessThanOrEqual(priceBox.x + 0.5)
      // The price is one line: the whole amount is visible.
      expect(priceBox.height).toBeLessThan(30)
      expect(priceBox.x + priceBox.width).toBeLessThanOrEqual(viewport.width)

      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      await testInfo.attach(`task-row-long-title-price-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
