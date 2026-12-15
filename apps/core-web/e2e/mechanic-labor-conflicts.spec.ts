import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

/** AUT-2505: mechanic conflicts carry their own code; the UI shows German plain text instead of the generic conflict. */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const detail = deWorkshop.mechanic.taskDetail
const codes = deErrors.codes
const genericConflict = 'Die Anfrage steht im Konflikt mit dem aktuellen Stand.'

const taskDetail = {
  taskId: TASK_ID,
  taskTitle: 'Demo task',
  taskStatus: 'IN_PROGRESS',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-12345AB', vin: 'VIN123' },
  bay: { id: 'bay-1', name: 'Bay 01' },
  sequence: 1,
  scheduledDate: '2026-08-27',
  partLines: [],
  updatedAt: '2026-08-27T10:00:00.000Z',
  hasOpenLaborEntry: true,
  runningTask: null,
  mechanicNotes: '',
  odometer: 80000,
  lineItems: [],
  createdAt: '2026-08-27T10:00:00.000Z',
}
const runningTask = {
  taskId: 'running-task',
  taskTitle: 'Bremsbeläge vorne erneuern',
  orderNumber: 'WO-2026-0003',
  plate: 'W-7741UA',
  startedAt: '2026-03-01T08:12:00.000Z',
}

async function open(page: Page, width: number, task: Record<string, unknown>, action: string, status: number, error: Record<string, unknown>) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(task)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/${action}`), (route) =>
    route.fulfill(json({ statusCode: status, message: 'internal english text', ...error }, status)),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.setViewportSize({ width, height: 812 })
  await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)
}

async function expectToast(page: Page, text: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: text })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(page.getByText(genericConflict)).toHaveCount(0)
  await expect(page.getByText(/[0-9a-f]{8}-[0-9a-f]{4}/)).toHaveCount(0)
}

for (const width of [375, 1280]) {
  test.describe(`Mechanic labor conflicts (AUT-2505) at ${width}px`, () => {
    test('start while another task runs says so and offers to switch', async ({ page }, testInfo) => {
      await open(
        page,
        width,
        { ...taskDetail, taskStatus: 'NOT_STARTED', hasOpenLaborEntry: false },
        'start',
        409,
        { code: 'LABOR_ENTRY_ALREADY_OPEN', runningTaskId: runningTask.taskId },
      )
      // The page learns about the running task from the reload after the refusal.
      await page.unroute(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`))
      await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
        route.fulfill(json({ ...taskDetail, taskStatus: 'NOT_STARTED', hasOpenLaborEntry: false, runningTask })),
      )
      await page.getByRole('button', { name: detail.header.start, exact: true }).click()

      await expectToast(page, codes.LABOR_ENTRY_ALREADY_OPEN)
      const dialog = page.getByRole('alertdialog')
      await expect(dialog.getByRole('button', { name: detail.switch.confirm })).toBeVisible()
      await testInfo.attach(`mechanic-labor-already-open-switch-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })

    test('pause without a running entry shows German plain text', async ({ page }, testInfo) => {
      await open(page, width, taskDetail, 'pause', 409, { code: 'LABOR_ENTRY_NOT_FOUND' })
      await page.getByRole('button', { name: detail.header.pause }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: detail.pause.reasons.WAITING_PARTS }).click()

      await expectToast(page, codes.LABOR_ENTRY_NOT_FOUND)
      await testInfo.attach(`mechanic-labor-entry-not-found-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })

    test('completing a completed task shows German plain text', async ({ page }, testInfo) => {
      await open(page, width, taskDetail, 'complete', 422, { code: 'TASK_ALREADY_COMPLETED' })
      await page.getByRole('button', { name: detail.header.complete }).click()
      await page.getByRole('alertdialog').getByRole('button', { name: detail.complete.confirm }).click()

      await expectToast(page, codes.TASK_ALREADY_COMPLETED)
      await testInfo.attach(`mechanic-task-already-completed-de-${width}`, {
        body: await page.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })
  })
}
