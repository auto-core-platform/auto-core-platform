import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1500: labor lines lead with the description; placeholder codes ("AW") are hidden, real codes sit below. */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const laborLine = (id: string, itemNo: string, description: string, qty: number) => ({
  id,
  type: 'LABOR',
  itemNo,
  description,
  qty,
  blocksCompletion: false,
})

function detail(lineItems: unknown[]) {
  return {
    taskId: TASK_ID,
    taskTitle: 'Ölservice',
    taskStatus: 'NOT_STARTED',
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0004',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    lineItems,
    createdAt: '2026-08-27T10:00:00.000Z',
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

async function mockApis(page: Page, lineItems: unknown[]) {
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v1/notices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}`), (route) => route.fulfill(json(detail(lineItems))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
}

for (const width of [375, 1280]) {
  test.describe(`Mechanic task labor card (AUT-1500, ${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('AW placeholder code is hidden, description leads and hours are de-AT', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, [laborLine('l1', 'AW', 'Motoröl und Ölfilter wechseln', 0.6)])
      await new AutoCorePage(page, 'Mechanic').navigate(`/mechanic/tasks/${TASK_ID}`)

      const card = page.getByTestId('mechanic-labor-card')
      await expect(card.getByText('Motoröl und Ölfilter wechseln', { exact: true })).toBeVisible()
      await expect(card.getByText('0,6 Std.', { exact: true })).toBeVisible()
      await expect(card.getByText(/AW/)).toHaveCount(0)
      await expect(card.getByText('0.6 Std.', { exact: true })).toHaveCount(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-labor-aw-hidden-de-${width}`, {
        body: await card.screenshot(),
        contentType: 'image/png',
      })
    })

    test('real manufacturer code is shown below the description', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, [laborLine('l2', 'VW-1234', 'Bremsflüssigkeit wechseln', 1.5)])
      await new AutoCorePage(page, 'Mechanic').navigate(`/mechanic/tasks/${TASK_ID}`)

      const card = page.getByTestId('mechanic-labor-card')
      const description = card.getByText('Bremsflüssigkeit wechseln', { exact: true })
      const code = card.getByText('VW-1234', { exact: true })
      await expect(description).toBeVisible()
      await expect(code).toBeVisible()
      const [descBox, codeBox] = [await description.boundingBox(), await code.boundingBox()]
      expect(codeBox!.y).toBeGreaterThan(descBox!.y)
      await expect(card.getByText('1,5 Std.', { exact: true })).toBeVisible()
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-labor-real-code-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Mechanic task vehicle file (AUT-3641, tablet 768x1024)', () => {
  test.use({ viewport: { width: 768, height: 1024 } })

  test('one tap shows technical data and last visits without overflow', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    await mockApis(page, [])
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/vehicle-file`), (route) =>
      route.fulfill(
        json({
          engineCode: 'CHZB',
          firstRegistrationDate: '2016-03-15',
          fuelType: 'PETROL',
          powerKw: 66,
          visits: [
            { orderId: 'o1', date: '2026-05-04T08:00:00.000Z', odometer: 61000, work: ['Zahnriemen und Wasserpumpe'] },
            { orderId: 'o2', date: '2025-04-02T08:00:00.000Z', odometer: 47000, work: ['Ölservice', 'Bremsflüssigkeit'] },
          ],
        }),
      ),
    )
    await new AutoCorePage(page, 'Mechanic').navigate(`/mechanic/tasks/${TASK_ID}`)

    const toggle = page.getByRole('button', { name: 'Technik & Historie' })
    await expect.poll(async () => Math.round((await toggle.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await toggle.click()

    await expect(page.getByText('CHZB', { exact: true })).toBeVisible()
    await expect(page.getByText('Zahnriemen und Wasserpumpe')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    expect(problems, 'console, page and request errors').toEqual([])
    await testInfo.attach('mechanic-vehicle-file-open-de-768', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Mechanic task check-in (AUT-3936, phone 375px)', () => {
  // Tall enough that the fixed bottom navigation does not cover the open section in the screenshot.
  test.use({ viewport: { width: 375, height: 1950 } })

  test('one tap shows damage, photo, warning lights and keys without overflow', async ({ page }, testInfo) => {
    const problems = collectProblems(page)
    await mockApis(page, [])
    const photo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" fill="#888"/></svg>')}`
    // Registered before navigate(): a page route ranks above the POM's context default.
    await page.route(AutoCorePage.apiRouteMatcher(`/api/mechanic/tasks/${TASK_ID}/check-in`), (route) =>
      route.fulfill(
        json({
          checkIn: {
            warningLights: ['Motorleuchte'],
            keyCount: 2,
            odometer: 80000,
            damages: [
              { id: 'd1', zoneId: 'LEFT_FRONT_DOOR', type: 'SCRATCH', note: 'alter Kratzer am Türgriff', photoUrls: [photo] },
              { id: 'd2', zoneId: 'ROOF', type: 'DENT', note: '', photoUrls: [] },
            ],
          },
        }),
      ),
    )
    await new AutoCorePage(page, 'Mechanic').navigate(`/mechanic/tasks/${TASK_ID}`)

    const toggle = page.getByRole('button', { name: 'Bei Annahme: Motorleuchte, 2 Schäden, 2 Schlüssel' })
    await expect.poll(async () => Math.round((await toggle.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await toggle.click()

    await expect(page.getByRole('img', { name: 'Foto 1: Linke Tür vorn' })).toBeVisible()
    await expect(page.getByText('alter Kratzer am Türgriff', { exact: false })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    expect(problems, 'console, page and request errors').toEqual([])
    await testInfo.attach('mechanic-check-in-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
