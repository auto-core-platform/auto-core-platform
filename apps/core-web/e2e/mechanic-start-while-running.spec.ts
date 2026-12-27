import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-1482: one "Starten" button per task. While another task runs it opens the switch dialog naming that task.
 */
const TASK_ID = '5b0f3c8e-2a4d-4f0e-9a11-0c2d7e6a1b01'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const text = deWorkshop.mechanic.taskDetail

const runningTask = {
  taskId: 'running-task',
  taskTitle: 'Bremsbeläge vorne erneuern',
  orderNumber: 'WO-2026-0003',
  plate: 'W-7741UA',
  startedAt: '2026-03-01T08:12:00.000Z',
}

function detail(overrides: Record<string, unknown> = {}) {
  return {
    taskId: TASK_ID,
    taskTitle: 'Batterie testen und erneuern',
    taskStatus: 'NOT_STARTED',
    hasOpenLaborEntry: false,
    runningTask: null,
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0004',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'Škoda', model: 'Fabia', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    blockedByParts: false,
    lineItems: [],
    createdAt: '2026-03-01T07:00:00.000Z',
    updatedAt: '2026-03-01T07:00:00.000Z',
    ...overrides,
  }
}

function collectProblems(page: Page, allowed?: { status: number; urlPart: string }) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    if (allowed && message.text().includes(`status of ${allowed.status}`) && message.location().url.includes(allowed.urlPart)) return
    problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => problems.push(`requestfailed: ${request.url()}`))
  page.on('response', (response) => {
    if (response.status() < 400) return
    if (allowed && response.status() === allowed.status && response.url().includes(allowed.urlPart)) return
    problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page, task: () => unknown) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(task())))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

const startButton = (page: Page) => page.getByRole('button', { name: text.header.start, exact: true })
const runningDescription = /„Bremsbeläge vorne erneuern“ \(WO-2026-0003, W-7741UA\) läuft seit \d{2}:\d{2}\. Warum pausieren Sie sie\?/

test.describe('Mechanic start while another task runs (AUT-1482)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('Starten opens the switch dialog naming the running task, confirming switches', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    let switched = false
    let startCalls = 0
    await mockApis(page, () => (switched ? detail({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: true }) : detail({ runningTask })))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/start`), (route) => {
      startCalls += 1
      return route.fulfill(json({ code: 'LABOR_ENTRY_ALREADY_OPEN', message: 'x', runningTaskId: runningTask.taskId }, 409))
    })
    let switchBody: unknown = null
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/switch`), (route) => {
      switched = true
      switchBody = route.request().postDataJSON()
      return route.fulfill(json(detail({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: true })))
    })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await expect(startButton(page)).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'Hier weitermachen' })).toHaveCount(0)
    await startButton(page).click()

    const dialog = page.getByRole('alertdialog')
    await expect(dialog.getByText(runningDescription)).toBeVisible()
    // AUT-2612: no reason is preselected; the confirm button is locked and says why right below it.
    for (const reason of [text.switch.reasons.WAITING_PARTS, text.switch.reasons.WAITING_CUSTOMER, text.switch.reasons.SWITCHED_TO_HIGHER_PRIORITY]) {
      await expect(dialog.getByRole('radio', { name: reason })).toHaveAttribute('aria-checked', 'false')
    }
    await expect(dialog.getByRole('button', { name: text.switch.confirm })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(text.switch.reasonRequired)
    await testInfo.attach('mechanic-start-switch-dialog-no-preselection-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('radio', { name: text.switch.reasons.SWITCHED_TO_HIGHER_PRIORITY }).click()
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('mechanic-start-switch-dialog-reason-chosen-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('button', { name: text.switch.confirm }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: text.header.pause, exact: true })).toBeVisible()
    expect(startCalls).toBe(0)
    expect(switchBody).toEqual({ previousPauseReason: 'SWITCHED_TO_HIGHER_PRIORITY' })
    expect(problems, 'no console or network errors in the switch flow').toEqual([])
    await testInfo.attach('mechanic-start-switched-running-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('a wrong start is taken back with the large Rückgängig button in the toast (AUT-3209)', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    let started = false
    let undoBody: unknown = null
    await mockApis(page, () => (started ? detail({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: true }) : detail()))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/start`), (route) => {
      started = true
      return route.fulfill(json(detail({ taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: true })))
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/undo`), (route) => {
      started = false
      undoBody = route.request().postDataJSON()
      return route.fulfill(json(detail()))
    })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    await startButton(page).click()
    const undo = page.getByRole('button', { name: text.lifecycle.undo, exact: true })
    await expect(undo).toBeInViewport({ ratio: 1 })
    await expect(async () => {
      const box = await undo.boundingBox()
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44)
      expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(44)
    }).toPass()
    await testInfo.attach('mechanic-start-undo-toast-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await undo.click()
    await expect(page.getByText(text.lifecycle.toast.undone)).toBeVisible()
    await expect(startButton(page)).toBeVisible()
    expect(undoBody).toEqual({ action: 'START' })
    expect(problems, 'no console or network errors in the undo flow').toEqual([])
    await testInfo.attach('mechanic-start-undone-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
