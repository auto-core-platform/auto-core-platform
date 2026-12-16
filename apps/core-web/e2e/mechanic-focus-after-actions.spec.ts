import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2614 (R26): Starten and Pausieren replace the button that had focus; focus must not fall to <body>.
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const header = deWorkshop.mechanic.taskDetail.header
const pause = deWorkshop.mechanic.taskDetail.pause

const base = {
  taskId: TASK_ID,
  taskTitle: 'Demo task',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, plate: 'W-12345AB', vin: 'VIN123' },
  bay: { id: 'bay-1', name: 'Bay 01' },
  sequence: 1,
  scheduledDate: '2026-08-27',
  partLines: [],
  updatedAt: '2026-08-27T10:00:00.000Z',
  runningTask: null,
  mechanicNotes: '',
  odometer: 80000,
  lineItems: [],
  createdAt: '2026-08-27T10:00:00.000Z',
}
const states = {
  NOT_STARTED: { ...base, taskStatus: 'NOT_STARTED', hasOpenLaborEntry: false },
  IN_PROGRESS: { ...base, taskStatus: 'IN_PROGRESS', hasOpenLaborEntry: true },
  PAUSED: { ...base, taskStatus: 'PAUSED', hasOpenLaborEntry: false },
}

for (const width of [375, 1280]) {
  test(`Starten and Pausieren never leave focus on body (de, ${width})`, async ({ page }, testInfo) => {
    let current: keyof typeof states = 'NOT_STARTED'
    const onBody = () => page.evaluate(() => document.activeElement === document.body)
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(states[current])))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/start`), (route) => {
      current = 'IN_PROGRESS'
      return route.fulfill(json(states[current]))
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/pause`), (route) => {
      current = 'PAUSED'
      return route.fulfill(json(states[current]))
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
      route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
    )
    await page.setViewportSize({ width, height: 812 })
    await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

    const start = page.getByRole('button', { name: header.start, exact: true })
    await start.focus()
    await start.click()
    const pauseButton = page.getByRole('button', { name: header.pause, exact: true })
    await expect(pauseButton).toBeVisible()
    await expect(start).toHaveCount(0)
    await expect.poll(onBody).toBe(false)
    await testInfo.attach(`aut-2614-mechanic-start-focus-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })

    await pauseButton.click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByRole('button', { name: pause.reasons.WAITING_CUSTOMER }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: header.resume, exact: true })).toBeVisible()
    await expect.poll(onBody).toBe(false)
    await testInfo.attach(`aut-2614-mechanic-pause-focus-de-${width}`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })
}
