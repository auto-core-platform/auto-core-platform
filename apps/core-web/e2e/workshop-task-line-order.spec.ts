import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

const CAPTURE_ORDER = ['BRK-003', 'BP-1026-HEL', 'BRK-004']

test('task editor lists lines in capture order, not by id (AUT-1934)', async ({ page }, testInfo) => {
  const base = createMockWorkshopOrder({ id: 'wo-aut-1934', order_number: 'WO-2026-1934', status: 'INTAKE' })
  const order = {
    ...base,
    tasks: base.tasks.map((task) => ({
      ...task,
      // ids deliberately sort differently from the capture order
      lineItems: CAPTURE_ORDER.map((itemNo, index) => ({
        id: `line-${['c', 'a', 'b'][index]}`,
        type: 'PART',
        itemNo,
        description: `Position ${itemNo}`,
        qty: 1,
        unitPrice: 10,
      })),
    })),
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-aut-1934'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-aut-1934/estimates'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  )
  await page.setViewportSize({ width: 375, height: 900 })
  await new AutoCorePage(page, 'Order').navigate('/workshop/orders/wo-aut-1934')
  await page.getByRole('button', { name: /General Inspection/ }).click({ position: { x: 20, y: 10 } })

  const last = page.getByText('Position BRK-004').first()
  await expect(last).toBeVisible()
  const texts = await Promise.all(CAPTURE_ORDER.map((itemNo) => page.getByText(`Position ${itemNo}`).first().boundingBox()))
  const tops = texts.map((box) => box?.y ?? -1)
  expect(tops.every((y) => y >= 0)).toBe(true)
  expect(tops).toEqual([...tops].sort((a, b) => a - b))
  await last.scrollIntoViewIfNeeded()
  await testInfo.attach('editor-line-order-capture-de-375', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
