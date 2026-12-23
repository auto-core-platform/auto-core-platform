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
    await page.getByPlaceholder('Aufgaben, Kennzeichen, Aufträge…').fill('W-90UA')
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
})

test.describe('AUT-2609: mechanic type-ahead', () => {
  const ROUTES = [
    { name: 'queue', path: '/mechanic/queue' },
    { name: 'task', path: `/mechanic/tasks/${TASK_ID}` },
  ]

  for (const width of [1024, 390]) {
    test(`WHEN Ctrl+K is pressed and "Bremse" typed at once on the mechanic queue and task at ${width}px THEN the field holds it`, async ({ page }, testInfo) => {
      test.setTimeout(60_000)
      const problems = watchForErrors(page)
      const queries: string[] = []
      await mockApis(page, [taskHit])
      await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => {
        queries.push((route.request().postDataJSON() as { q: string }).q)
        return route.fulfill({
          status: 200,
          contentType: 'application/x-ndjson',
          body: `${JSON.stringify({ type: 'mechanic_task', results: [taskHit] })}\n`,
        })
      })
      await page.setViewportSize({ width, height: 812 })
      // Hold the lazy chunk back so keystrokes arrive before the palette input exists.
      await page.route(/GlobalSearch/, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500))
        await route.continue()
      })
      const mechanic = new AutoCorePage(page, 'Mechanic')

      for (const { name, path } of ROUTES) {
        await test.step(`type-ahead on ${name}`, async () => {
          await mechanic.navigate(path)
          await page.keyboard.press('ControlOrMeta+k')
          await page.keyboard.type('Bremse')
          const input = page.getByPlaceholder('Aufgaben, Kennzeichen, Aufträge…')
          await expect(input).toBeVisible({ timeout: 15_000 })
          await expect(input).toHaveValue('Bremse')
          await expect(input).toBeFocused()
          await testInfo.attach(`mechanic-type-ahead-${name}-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
        })
      }
      // The search starts a moment after the last key.
      await expect.poll(() => queries).toContain('Bremse')
      expect(problems).toEqual([])
    })
  }
})

test.describe('AUT-2610: mechanic palette copy and prefix hits', () => {
  for (const width of [375, 1280]) {
    test(`WHEN a mechanic opens Strg+K at ${width}px THEN action names are translated and only "mt:" is offered`, async ({ page }, testInfo) => {
      const problems = watchForErrors(page)
      await mockApis(page, [taskHit])
      await page.addInitScript(() => window.localStorage.setItem('e2e-tyre-qr-scan-enabled', 'true'))
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

      await page.keyboard.press('ControlOrMeta+k')
      await expect(page.getByPlaceholder('Aufgaben, Kennzeichen, Aufträge…')).toBeVisible()
      await expect(page.getByText('Reifenetikett scannen')).toBeVisible()
      await expect(page.getByText('tyreStorage.scan.action')).toHaveCount(0)
      const help = page.getByTestId('palette-prefix-help')
      await expect(help.getByText('mt:')).toBeVisible()
      await expect(help.getByRole('listitem')).toHaveCount(1)
      await expect(help.getByText('k:', { exact: true })).toHaveCount(0)
      await expect(help.getByText('Kunden')).toHaveCount(0)
      await testInfo.attach(`mechanic-palette-prefix-help-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test(`WHEN a mechanic types "WO" at ${width}px THEN own tasks with WO- orders are the hit`, async ({ page }, testInfo) => {
      const queries: string[] = []
      await mockApis(page, [taskHit])
      await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => {
        queries.push((route.request().postDataJSON() as { q: string }).q)
        return route.fulfill({
          status: 200,
          contentType: 'application/x-ndjson',
          body: `${JSON.stringify({ type: 'mechanic_task', results: [taskHit] })}\n`,
        })
      })
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, 'Mechanic').navigate('/mechanic/queue')

      await page.keyboard.press('ControlOrMeta+k')
      await page.getByPlaceholder('Aufgaben, Kennzeichen, Aufträge…').fill('WO')
      await expect(page.getByRole('option', { name: /WO-2026-0004/ })).toBeVisible()
      await expect(page.getByText(/Keine Ihrer Aufgaben/)).toHaveCount(0)
      expect(queries).toContain('WO')
      await testInfo.attach(`mechanic-palette-wo-prefix-hit-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
