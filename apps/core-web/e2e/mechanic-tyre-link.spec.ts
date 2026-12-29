import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { measurement } from '../src/features/tyre-report/tyre-report.test-fixtures'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2106: the mechanic reaches the tyre report from the task detail and returns to the task.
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

function collectProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('e2e-active-role', 'TECH')
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  })
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/vehicles/v1/notices']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(task)))
  let saved: Array<typeof measurement> = [{ ...measurement, workshopOrderId: ORDER_ID }]
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements`), (route) => {
    if (route.request().method() === 'POST') {
      saved = [{ ...measurement, workshopOrderId: ORDER_ID, id: 'measurement-saved' }]
      return route.fulfill(json(saved[0], 201))
    }
    return route.fulfill(json({ data: saved, total: saved.length, page: 1, limit: 20 }))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/v1'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '768', width: 768, height: 1024 },
]) {
  test.describe(`Mechanic tyre link (AUT-2106, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('task detail opens the tyre report and Zurück returns to the task', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page)
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      const measure = page.getByRole('link', { name: deWorkshop.mechanic.taskDetail.measureTyres })
      await expect(measure).toBeVisible()
      expect((await measure.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`mechanic-task-measure-tyres-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await measure.click()
      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}\\?taskId=${TASK_ID}$`))
      const back = page.getByRole('link', { name: deWorkshop.tyreReport.backToTask })
      await expect(back).toBeVisible()
      await expect(page.getByTestId('tyre-report-subject')).toContainText(vehicle.plate)
      await expect(page.getByTestId('tyre-report-subject')).toContainText(task.orderNumber)
      await expect(page.getByText(deWorkshop.tyreReport.title, { exact: true }).first()).toBeVisible()
      await testInfo.attach(`mechanic-tyre-report-back-to-task-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.locator('[data-action-id="workOrder.recordTyreMeasurement"]').click()
      const dialog = page.getByRole('dialog', { name: deWorkshop.tyreReport.record })
      await expect(dialog).toBeVisible()
      for (const position of ['FL', 'FR', 'RL', 'RR'] as const) {
        await dialog
          .getByRole('textbox', { name: `${deWorkshop.tyreReport.positions[position]} ${deWorkshop.tyreReport.treadLabel}`, exact: true })
          .fill('4,25')
      }
      const front = deWorkshop.tyreReport.axles.front
      await dialog.getByRole('textbox', { name: `${front} ${deWorkshop.tyreReport.fields.dot}`, exact: true }).fill('1220')
      await dialog.getByRole('textbox', { name: `${front} ${deWorkshop.tyreReport.fields.brand}`, exact: true }).fill('Synthetic brand')
      await dialog.getByRole('button', { name: deWorkshop.tyreReport.save, exact: true }).click()
      await expect(dialog).toBeHidden()
      await expect(back).toBeVisible()
      await expect(page).toHaveURL(new RegExp(`taskId=${TASK_ID}`))
      await testInfo.attach(`mechanic-tyre-report-after-save-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await back.click()
      await expect(page).toHaveURL(new RegExp(`/mechanic/tasks/${TASK_ID}$`))
      await expect(page.getByRole('heading', { name: task.taskTitle })).toBeVisible()
      expect(problems, 'console, page and request errors').toEqual([])
    })
  })
}

/** AUT-4036: an order link leads the mechanic to their tasks of that order. */
test.describe('Mechanic order link (AUT-4036, 375px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('order link lists the own tasks and opens one', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    await mockApis(page)
    const queued = (taskId: string, taskTitle: string) => ({
      ...task, taskId, taskTitle, hasWorkshopNote: false, partLines: [],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) =>
      route.fulfill(json({ data: [queued(TASK_ID, task.taskTitle), queued('t2', 'Ölservice')], planned: [], doneToday: [] })),
    )
    await new AutoCorePage(page, '').navigate(`/workshop/orders/${ORDER_ID}`)

    const own = page.getByRole('link', { name: task.taskTitle })
    await expect(own).toBeVisible()
    await expect(page.getByRole('heading', { name: new RegExp(task.orderNumber) })).toBeVisible()
    await expect.poll(async () => Math.round((await own.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('mechanic-order-tasks-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await own.click()
    await expect(page).toHaveURL(new RegExp(`/mechanic/tasks/${TASK_ID}$`))
    await expect(page.getByRole('heading', { name: task.taskTitle })).toBeVisible()
    expect(problems, 'console, page and request errors').toEqual([])
  })
})
