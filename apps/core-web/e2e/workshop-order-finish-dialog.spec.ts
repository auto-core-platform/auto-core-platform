import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

/**
 * AUT-2026: checking off the last open task finishes the order, so a dialog announces that before anything is sent.
 * The API is mocked; the backend completion is covered by the core-api specs.
 */

const ORDER_ID = 'order-aut-2026'
const TASK_PATCH = new RegExp(`/api/workshop/orders/${ORDER_ID}/tasks/TASK-1(\\?.*)?$`)

async function mockOrder(page: Page) {
  const order = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-0009',
    status: 'IN_PROGRESS',
    tasks: [
      { id: 'TASK-0', title: 'Bremsen prüfen', done: true, status: 'DONE', lineItems: [], mechanicNotes: '' },
      { id: 'TASK-1', title: 'Batterie testen und erneuern', done: false, status: 'IN_PROGRESS', lineItems: [], mechanicNotes: '' },
    ] as never,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/communications`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  const patches: Array<Record<string, unknown>> = []
  await page.route(TASK_PATCH, async (route) => {
    patches.push(route.request().postDataJSON() as Record<string, unknown>)
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...order, status: 'COMPLETED' }) })
  })
  return patches
}

const checkboxName = 'Aufgabe „Batterie testen und erneuern“ als erledigt markieren'

test.describe('Workshop order: finish announcement (AUT-2026)', () => {
  test('WHEN the last open task is checked THEN a dialog shows time, open items and notification before anything is sent', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

    await page.getByRole('checkbox', { name: checkboxName }).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByRole('heading', { name: 'Auftrag WO-2026-0009 fertigmelden?' })).toBeVisible()
    await expect(dialog.getByText('Ist-Zeit', { exact: true })).toBeVisible()
    await expect(dialog.getByText('Keine Arbeitszeit gestempelt (Ist 0,00 h).')).toBeVisible()
    await expect(dialog.getByText('Keine offenen Punkte.')).toBeVisible()
    await expect(dialog.getByText(/Kunde wird per E-Mail benachrichtigt/)).toBeVisible()
    expect(patches).toHaveLength(0)
    await testInfo.attach('aut-2026-finish-dialog-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN "Abbrechen" is chosen THEN task and order stay unchanged', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    await page.getByRole('alertdialog').getByRole('button', { name: 'Abbrechen' }).click()

    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: checkboxName })).not.toBeChecked()
    expect(patches).toHaveLength(0)
    await testInfo.attach('aut-2026-finish-cancelled-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN "Fertigmelden" is chosen THEN the task is sent as DONE', async ({ page }, testInfo) => {
    const patches = await mockOrder(page)
    await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
    await page.getByRole('checkbox', { name: checkboxName }).click()

    await page.getByRole('alertdialog').getByRole('button', { name: 'Fertigmelden' }).click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ status: 'DONE' })
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await testInfo.attach('aut-2026-finish-confirmed-de-desktop', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test.describe('touch tablet 768x1024', () => {
    test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true, isMobile: true })

    test('WHEN the pointer is coarse THEN the task checkbox hit area is at least 44 px', async ({ page }, testInfo) => {
      await mockOrder(page)
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
      const checkbox = page.getByRole('checkbox', { name: checkboxName })
      await expect(checkbox).toBeVisible()

      const hit = (await checkbox.locator('xpath=..').boundingBox())!
      expect(hit.width).toBeGreaterThanOrEqual(44)
      expect(hit.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach('aut-2026-task-checkbox-touch-de-768', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})
