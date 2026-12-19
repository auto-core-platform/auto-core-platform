import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2703: the bottom button of the mechanic task only reloads, so it is an icon button named "Neu laden".
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const ORDER_ID = '80400000-0000-4000-8000-000000000001'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const vehicle = { id: 'v1', make: 'Audi', model: 'A4', year: 2018, vin: 'VIN123', plate: 'W-12345AB' }

const task = {
  taskId: TASK_ID,
  taskTitle: 'Räderwechsel',
  taskStatus: 'NOT_STARTED',
  hasOpenLaborEntry: false,
  mechanicNotes: '',
  orderId: ORDER_ID,
  orderNumber: 'WO-2026-0003',
  reportedComplaint: null,
  odometer: 80000,
  vehicle,
  bay: null,
  sequence: 1,
  scheduledDate: null,
  blockedByParts: false,
  lineItems: [],
  createdAt: '2026-08-27T10:00:00.000Z',
  updatedAt: '2026-08-27T10:00:00.000Z',
}

async function mockApis(page: Page, onTaskRequest: () => void) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-active-role', 'TECH')
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  })
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/vehicles/v1/notices']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => {
    onTaskRequest()
    return route.fulfill(json(task))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/v1'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Mechanic task reload button (AUT-2703, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('icon button named Neu laden reloads the task and no Aufgabe aktualisieren text remains', async ({ page }, testInfo) => {
      let taskRequests = 0
      await mockApis(page, () => {
        taskRequests += 1
      })
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)
      await expect(page.getByRole('heading', { name: task.taskTitle })).toBeVisible()

      const reload = page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.refreshTask, exact: true })
      await reload.scrollIntoViewIfNeeded()
      await expect(reload).toBeVisible()
      await expect(reload).toHaveText('')
      expect((await reload.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect(page.getByText('Aufgabe aktualisieren')).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'Aufgabe aktualisieren' })).toHaveCount(0)
      expect(deWorkshop.mechanic.taskDetail.refreshTask).toBe('Neu laden')

      await reload.hover()
      await expect(page.getByRole('tooltip').getByText('Neu laden')).toBeVisible()
      await testInfo.attach(`mechanic-task-reload-icon-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      const before = taskRequests
      await reload.click()
      await expect.poll(() => taskRequests).toBeGreaterThan(before)
    })
  })
}
