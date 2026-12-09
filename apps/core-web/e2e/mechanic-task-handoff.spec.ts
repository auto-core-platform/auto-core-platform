import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-1499: after "Abschließen" the mechanic is offered the next task of the same order (one tap), or told the order is done.
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const NEXT_ID = '9a1b2c3d-16d5-43a0-b5f5-9ce3a5fdc96c'
const text = deWorkshop.mechanic.taskDetail
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const vehicle = { id: 'v1', make: 'Audi', model: 'A4', year: 2018, vin: 'VIN123', plate: 'W-12345AB' }

function detail(id: string, title: string, status: string, sequence: number) {
  return {
    taskId: id,
    taskTitle: title,
    taskStatus: status,
    hasOpenLaborEntry: status === 'IN_PROGRESS',
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0003',
    reportedComplaint: null,
    odometer: 80000,
    vehicle,
    bay: null,
    sequence,
    scheduledDate: null,
    blockedByParts: false,
    lineItems: [],
    createdAt: '2026-08-27T10:00:00.000Z',
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

function queueItem(id: string, title: string, status: string, sequence: number) {
  return {
    taskId: id,
    taskTitle: title,
    taskStatus: status,
    orderId: 'order-1',
    orderNumber: 'WO-2026-0003',
    vehicle,
    sequence,
    partLines: [],
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

function collectProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page, queue: unknown[]) {
  let current = detail(TASK_ID, 'Bremsen prüfen', 'IN_PROGRESS', 1)
  for (const path of ['/api/me/sites', '/api/saved-views', '/api/vehicles/v1/notices']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: queue })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(current)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/complete`), (route) => {
    current = detail(TASK_ID, 'Bremsen prüfen', 'DONE', 1)
    return route.fulfill(json(current))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${NEXT_ID}`), (route) =>
    route.fulfill(json(detail(NEXT_ID, '§57a-Begutachtung', 'IN_PROGRESS', 2))),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${NEXT_ID}/start`), (route) =>
    route.fulfill(json(detail(NEXT_ID, '§57a-Begutachtung', 'IN_PROGRESS', 2))),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

async function completeTask(page: Page) {
  await page.getByRole('button', { name: deWorkshop.mechanic.taskDetail.header.complete, exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: text.complete.confirm }).click()
}

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1280', width: 1280, height: 800 },
]) {
  test.describe(`Mechanic task handoff (AUT-1499, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('open task of the same order is listed on the task', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, [
        queueItem(TASK_ID, 'Bremsen prüfen', 'IN_PROGRESS', 1),
        queueItem(NEXT_ID, '§57a-Begutachtung', 'NOT_STARTED', 2),
      ])
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByText(text.siblings.title, { exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: /§57a-Begutachtung/ })).toBeVisible()
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-siblings-listed-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test('after Abschließen the next task is offered and starts with one tap', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, [
        queueItem(TASK_ID, 'Bremsen prüfen', 'IN_PROGRESS', 1),
        queueItem(NEXT_ID, '§57a-Begutachtung', 'NOT_STARTED', 2),
      ])
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)
      await completeTask(page)

      await expect(page.getByText(text.handoff.next.replace('{{title}}', '§57a-Begutachtung'))).toBeVisible()
      const startNext = page.getByRole('button', { name: text.handoff.startNext, exact: true })
      await expect(startNext).toBeVisible()
      await testInfo.attach(`mechanic-handoff-next-task-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await startNext.click()
      await expect(page).toHaveURL(new RegExp(`/mechanic/tasks/${NEXT_ID}$`))
      expect(problems, 'console, page and request errors').toEqual([])
    })

    test('last own task of the order: no-more-tasks hint and way back to the queue', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, [queueItem(TASK_ID, 'Bremsen prüfen', 'IN_PROGRESS', 1)])
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)
      await completeTask(page)

      await expect(page.getByText(text.handoff.noMoreTasks, { exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: text.handoff.startNext })).toHaveCount(0)
      await expect(page.getByRole('button', { name: text.handoff.toQueue, exact: true })).toBeVisible()
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-handoff-no-more-tasks-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
