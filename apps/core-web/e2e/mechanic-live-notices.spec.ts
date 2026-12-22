import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-3186: what the mechanic sees when the queue or the open task reloads. The mock bundle has no socket, so the
 * reload is triggered by the reload buttons; e2e-fullstack/mechanic-queue-realtime.journey.spec.ts proves the live push.
 */
const TASK_ID = '31860000-0000-4000-8000-000000000001'
const ORDER_ID = '31860000-0000-4000-8000-000000000002'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const vehicle = { id: 'v1', make: 'Audi', model: 'A4', year: 2018, vin: 'VIN123', plate: 'W-12345AB' }

const task = {
  taskId: TASK_ID,
  taskTitle: 'Bremsen erneuern',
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

const queueItem = (partExecutionStatus: string) => ({
  ...task,
  hasOpenLaborEntry: false,
  partLines: [{ id: 'line-1', description: 'Bremsbelag', quantity: 1, partExecutionStatus }],
})

async function openMechanic(page: Page, path: string, state: { queue: unknown[]; taskGone: boolean }) {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(() => {
    localStorage.setItem('e2e-active-role', 'TECH')
    localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
  })
  for (const apiPath of ['/api/me/sites', '/api/saved-views', '/api/vehicles/v1/notices']) {
    await page.route(AutoCorePage.apiRouteMatcher(apiPath), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: state.queue })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) =>
    route.fulfill(state.taskGone ? json({ message: 'Task not found.' }, 404) : json(task)),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/v1'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await new AutoCorePage(page, '').navigate(path)
}

const reloadQueue = (page: Page) => page.getByRole('button', { name: deWorkshop.mechanic.queue.refreshAria }).click()

async function expectNotice(page: Page, template: string) {
  const toast = page.locator('[data-sonner-toast]').filter({ hasText: template.replace('{{title}}', task.taskTitle) })
  await expect(toast).toBeVisible()
  await expect(toast).toHaveCSS('opacity', '1')
}

test.describe('Mechanic live notices (AUT-3186, 375px)', () => {
  test('WHEN the empty queue reloads with newly assigned work THEN a short notice names it', async ({ page }, testInfo) => {
    const state = { queue: [] as unknown[], taskGone: false }
    await openMechanic(page, '/mechanic/queue', state)
    await expect(page.getByRole('heading', { name: deWorkshop.mechanic.queue.title })).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0)

    state.queue = [queueItem('REQUESTED')]
    await reloadQueue(page)

    await expectNotice(page, deCommon.shell.mechanicNotices.newWork)
    await testInfo.attach('mechanic-notice-new-work-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the queue reloads with staged parts THEN a short notice says they are ready', async ({ page }, testInfo) => {
    const state = { queue: [queueItem('REQUESTED')] as unknown[], taskGone: false }
    await openMechanic(page, '/mechanic/queue', state)
    await expect(page.getByRole('heading', { name: task.taskTitle })).toBeVisible()

    state.queue = [queueItem('STAGED')]
    await reloadQueue(page)

    await expectNotice(page, deCommon.shell.mechanicNotices.partsReady)
    await testInfo.attach('mechanic-notice-parts-ready-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the open task reloads with 404 THEN it is gone together with its Start button', async ({ page }, testInfo) => {
    const state = { queue: [] as unknown[], taskGone: false }
    await openMechanic(page, `/mechanic/tasks/${TASK_ID}`, state)
    const start = page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.header.start, exact: true })
    await expect(start).toBeVisible()

    state.taskGone = true
    await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.refreshTask, exact: true }).click()

    await expect(page.getByText(deWorkshop.mechanic.taskDetail.notFound)).toBeVisible()
    await expect(start).toHaveCount(0)
    await testInfo.attach('mechanic-task-gone-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
