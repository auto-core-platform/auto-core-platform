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

test('WHEN title and text are corrected and a line is copied and moved at 375px THEN the task shows the new state (AUT-4061)', async ({ page }, testInfo) => {
  const orderId = 'wo-aut-4061'
  const base = createMockWorkshopOrder({ id: orderId, order_number: 'WO-2026-4061', status: 'INTAKE' })
  const lines = [
    { id: 'line-pads', type: 'PART', itemNo: 'BRK-P1', description: 'Bremsbelg', qty: 1, unitPrice: 74 },
    { id: 'line-work', type: 'LABOR', itemNo: 'BRK-001', description: 'Bremsen wechseln', qty: 1, unitPrice: 95 },
  ]
  let task = { ...base.tasks[0], lineItems: lines }
  const order = () => ({ ...base, tasks: [task] })
  const writes: string[] = []
  await page.setViewportSize({ width: 375, height: 800 })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}`), (route) => route.fulfill({ json: order() }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${orderId}/estimates`), (route) => route.fulfill({ json: [] }))
  await page.route(`**/api/workshop/orders/${orderId}/tasks/**`, async (route) => {
    const request = route.request()
    // Reads below a task are lists (labor times of the task).
    if (request.method() === 'GET') return route.fulfill({ json: [] })
    const path = new URL(request.url()).pathname.split('/tasks/')[1]
    writes.push(`${request.method()} ${path}`)
    const body = request.postDataJSON() as { title?: string; items?: typeof lines; lineIds?: string[] } | null
    if (body?.title) task = { ...task, title: body.title }
    if (body?.items) task = { ...task, lineItems: body.items }
    if (body?.lineIds) task = { ...task, lineItems: body.lineIds.map((id) => task.lineItems.find((line) => line.id === id)!) }
    if (path.endsWith('/copy')) {
      const [first, ...rest] = task.lineItems
      task = { ...task, lineItems: [first, { ...first, id: 'line-copy' }, ...rest] }
    }
    await route.fulfill({ json: order() })
  })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${orderId}`)
  await page.getByRole('button', { name: /General Inspection/ }).click({ position: { x: 20, y: 10 } })

  const pencil = page.getByRole('button', { name: 'Titel ändern' })
  await expect.poll(async () => Math.round((await pencil.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await pencil.click()
  const title = page.getByRole('textbox', { name: 'Titel von General Inspection ändern' })
  await expect(title).toBeFocused()
  await title.fill('Bremsen vorne')
  await title.press('Enter')
  await expect(page.getByRole('button', { name: /Bremsen vorne/ }).first()).toBeVisible()

  await page.getByRole('button', { name: 'Bremsbelg', exact: true }).click()
  const description = page.getByRole('textbox', { name: 'Beschreibung von Bremsbelg ändern' })
  await description.fill('Bremsbelag')
  await description.press('Enter')
  await expect(page.getByRole('button', { name: 'Bremsbelag', exact: true })).toBeVisible()

  await page.getByRole('button', { name: 'Mehr zu Bremsbelag' }).click()
  await page.getByRole('menuitem', { name: 'Kopieren' }).click()
  await expect(page.getByRole('button', { name: 'Bremsbelag', exact: true })).toHaveCount(2)

  // The copy stands second; one step down puts it behind the labor line.
  await page.getByRole('button', { name: 'Mehr zu Bremsbelag' }).nth(1).click()
  await page.getByRole('menuitem', { name: 'Nach unten' }).click()
  const texts = page.getByRole('button', { name: /^(Bremsbelag|Bremsen wechseln)$/ })
  await expect(texts).toHaveText(['Bremsbelag', 'Bremsen wechseln', 'Bremsbelag'])
  await expect.poll(() => writes).toContain('PATCH TASK-1/line-order')

  await texts.last().scrollIntoViewIfNeeded()
  await testInfo.attach('task-rename-copy-move-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
