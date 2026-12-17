import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2705: when the reservation of a staged part does not exist (404), "Teile erhalten" names the cause in clear
 * German instead of the generic "Der Eintrag wurde nicht gefunden.".
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const receiveText = deWorkshop.mechanic.taskDetail.parts.receiveToast

const stagedLine = {
  id: 'line-1',
  type: 'PART',
  description: 'OF-1007-MAH',
  qty: 1,
  partExecutionStatus: 'STAGED',
  blocksCompletion: true,
}

const detail = {
  taskId: TASK_ID,
  taskTitle: 'Ölservice nach Herstellervorgabe',
  taskStatus: 'IN_PROGRESS',
  hasOpenLaborEntry: true,
  mechanicNotes: '',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  odometer: 80000,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
  bay: null,
  stagingToteCode: 'ZZ-TOTE-1',
  sequence: 1,
  scheduledDate: null,
  blockedByParts: true,
  lineItems: [stagedLine],
  createdAt: '2026-08-27T10:00:00.000Z',
  updatedAt: '2026-08-27T10:00:00.000Z',
}

async function mockApis(page: Page) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(detail)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/parts/line-1/receive`), (route) =>
    route.fulfill(json({ statusCode: 404, message: 'Parts reservation not found' }, 404)),
  )
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Receive part without reservation (AUT-2705, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height }, hasTouch: true })

    test('404 shows the clear reservation text, not "nicht gefunden"', async ({ page }, testInfo) => {
      await mockApis(page)
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      const button = page.getByRole('button', { name: `Teile erhalten: ${stagedLine.description}` })
      await expect(button).toBeVisible()
      expect((await button.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await button.tap()

      const toast = page.locator('[data-sonner-toast]').first()
      await expect(toast).toContainText(receiveText.notFound)
      await expect(toast).not.toContainText('nicht gefunden')
      await expect(button).toBeEnabled()
      await testInfo.attach(`mechanic-receive-no-reservation-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}
