import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/**
 * AUT-1495: Cmd+K as a mechanic only offers the mechanic's own tasks, and every hit opens the task.
 * The API is mocked; the session is the Mechanic role of the e2e harness.
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const taskHit = {
  type: 'mechanic_task',
  id: TASK_ID,
  title: 'Ölservice',
  subtitle: 'WO-2026-0004 · Renault Clio · W-90UA',
  href: `/mechanic/tasks/${TASK_ID}`,
  score: 1,
}

const taskDetail = {
  taskId: TASK_ID,
  taskTitle: 'Ölservice',
  taskStatus: 'NOT_STARTED',
  hasOpenLaborEntry: false,
  mechanicNotes: '',
  orderId: 'order-1',
  orderNumber: 'WO-2026-0004',
  reportedComplaint: null,
  odometer: 80000,
  vehicle: { id: 'v1', make: 'Renault', model: 'Clio', year: 2018, vin: 'VIN123', plate: 'W-90UA' },
  bay: null,
  sequence: 1,
  scheduledDate: null,
  blockedByParts: false,
  lineItems: [],
  createdAt: '2026-08-27T10:00:00.000Z',
  updatedAt: '2026-08-27T10:00:00.000Z',
}

function watchForErrors(page: Page) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/') && response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page, hits: unknown[]) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(taskDetail)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/x-ndjson',
      body: `${JSON.stringify({ type: 'mechanic_task', results: hits })}\n`,
    }),
  )
}

test.describe('AUT-1495: mechanic search', () => {
  test('WHEN a mechanic searches W-90UA THEN their task is offered and opens the task', async ({ page }, testInfo) => {
    const problems = watchForErrors(page)
    await mockApis(page, [taskHit])
    await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('W-90UA')
    const option = page.getByRole('option', { name: /Ölservice/ })
    await expect(option).toBeVisible()
    await expect(page.getByText('Meine Aufgaben')).toBeVisible()
    await testInfo.attach('mechanic-search-task-hit-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await option.click()
    await expect(page).toHaveURL(new RegExp(`/mechanic/tasks/${TASK_ID}$`))
    await expect(page.getByRole('heading', { name: /Ölservice/ })).toBeVisible()
    await testInfo.attach('mechanic-search-task-opened-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test.describe('phone', () => {
    test.use({ viewport: { width: 375, height: 812 }, hasTouch: true })

    test('WHEN nothing of the mechanic matches THEN the empty state names their tasks, not a full name', async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockApis(page, [])
      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

      await page.getByRole('navigation', { name: 'Schnellzugriff' }).getByRole('button', { name: 'Suche' }).tap()
      await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('Bremsbeläge')

      await expect(page.getByText('Keine Ihrer Aufgaben passt zu „Bremsbeläge“.')).toBeVisible()
      await expect(page.getByText('Aufgabentitel, Kennzeichen oder Auftragsnummer versuchen.')).toBeVisible()
      await expect(page.getByText(/Vollständigen Namen/)).toHaveCount(0)
      await testInfo.attach('mechanic-search-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  })
})
