import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-2612: the "+" of the mechanic bar is labelled "Befund" and opens the finding of a task (one open task:
 * directly, several: after a short pick).
 */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const vehicle = { id: 'v1', make: 'Škoda', model: 'Fabia', year: 2018, vin: 'VIN123', plate: 'W-12345AB' }

const queueItem = (taskId: string, taskTitle: string, taskStatus = 'NOT_STARTED') => ({
  taskId,
  taskTitle,
  taskStatus,
  orderId: 'order-1',
  orderNumber: `WO-${taskId}`,
  vehicle,
  sequence: 1,
  hasOpenLaborEntry: false,
  partLines: [],
  updatedAt: '2026-03-01T07:00:00.000Z',
})

const detail = (taskId: string, taskTitle: string) => ({
  ...queueItem(taskId, taskTitle),
  runningTask: null,
  mechanicNotes: '',
  reportedComplaint: null,
  odometer: 80000,
  bay: null,
  scheduledDate: null,
  blockedByParts: false,
  lineItems: [],
  createdAt: '2026-03-01T07:00:00.000Z',
})

async function mockApis(page: Page, tasks: ReturnType<typeof queueItem>[]) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: tasks })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  for (const task of tasks) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${task.taskId}`), (route) =>
      route.fulfill(json(detail(task.taskId, task.taskTitle))),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1280, height: 800 },
]) {
  test.describe(`Mechanic + Befund at ${viewport.width}px (AUT-2612)`, () => {
    test.use({ viewport })

    test('one open task: "Befund" is labelled and opens that task with the finding focused', async ({ page }, testInfo) => {
      await mockApis(page, [queueItem('t-one', 'Batterie testen')])
      await new AutoCorePage(page, '').navigate('/mechanic/queue')

      const plus = page.getByRole('navigation', { name: 'Schnellzugriff' }).getByRole('button', { name: 'Befund' })
      await expect(plus).toBeVisible()
      await expect(plus).toHaveText('Befund')
      expect((await plus.boundingBox())?.height).toBeGreaterThanOrEqual(43.5)
      await plus.click()

      await expect(page).toHaveURL(/\/mechanic\/tasks\/t-one$/)
      await expect(page.locator('#mechanic-finding-notes')).toBeFocused()
      await testInfo.attach(`mechanic-plus-befund-focused-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('several open tasks: a short pick comes first, then the finding of the chosen task', async ({ page }, testInfo) => {
      await mockApis(page, [queueItem('t-a', 'Batterie testen'), queueItem('t-b', 'Bremsen prüfen', 'IN_PROGRESS')])
      await new AutoCorePage(page, '').navigate('/mechanic/queue')

      await page.getByRole('navigation', { name: 'Schnellzugriff' }).getByRole('button', { name: 'Befund' }).click()
      const sheet = page.getByRole('dialog')
      await expect(sheet.getByText('Befund für welche Aufgabe?')).toBeVisible()
      await testInfo.attach(`mechanic-plus-befund-pick-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await sheet.getByRole('link', { name: /Bremsen prüfen/ }).click()
      await expect(page).toHaveURL(/\/mechanic\/tasks\/t-b$/)
      await expect(page.locator('#mechanic-finding-notes')).toBeFocused()
    })

    test('no open task: "Befund" is disabled', async ({ page }, testInfo) => {
      await mockApis(page, [])
      await new AutoCorePage(page, '').navigate('/mechanic/queue')

      const plus = page.getByRole('navigation', { name: 'Schnellzugriff' }).getByRole('button', { name: 'Keine Aufgabe für einen Befund' })
      await expect(plus).toBeDisabled()
      // The visible label stays short, so the other tabs keep their full text.
      await expect(plus).toHaveText('Befund')
      await expect(page.getByRole('navigation', { name: 'Schnellzugriff' }).getByRole('link', { name: 'Aufgaben' })).toHaveText('Aufgaben')
      await testInfo.attach(`mechanic-plus-befund-no-task-de-${viewport.width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
