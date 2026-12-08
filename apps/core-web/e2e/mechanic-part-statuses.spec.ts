import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-1480: every part execution status shows its own label and tone, never "Unbekannt".
 */
const TASK_ID = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

function detail(lineItems: unknown[], blockedByParts: boolean) {
  return {
    taskId: TASK_ID,
    taskTitle: 'Ölservice nach Herstellervorgabe',
    taskStatus: 'IN_PROGRESS',
    hasOpenLaborEntry: true,
    mechanicNotes: '',
    orderId: 'order-1',
    orderNumber: 'WO-2026-0004',
    reportedComplaint: null,
    odometer: 80000,
    vehicle: { id: 'v1', make: 'VW', model: 'Golf', year: 2018, vin: 'VIN123', plate: 'W-12345AB' },
    bay: null,
    sequence: 1,
    scheduledDate: null,
    blockedByParts,
    lineItems,
    createdAt: '2026-08-27T10:00:00.000Z',
    updatedAt: '2026-08-27T10:00:00.000Z',
  }
}

/** Console errors, page errors, failed requests and 4xx/5xx responses, minus an explicitly allowed intended refusal. */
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


const line = (id: string, description: string, partExecutionStatus: string | null) => ({
  id,
  type: 'PART',
  description,
  qty: 1,
  partExecutionStatus,
  blocksCompletion: false,
})
const lines = [
  line('l1', 'Ölfilter', 'PENDING_PICK'),
  line('l2', 'Bremsbeläge', 'STAGED'),
  line('l3', 'Motoröl', 'CONSUMED'),
  line('l4', 'Zündkerzen', 'CANCELLED'),
  line('l5', 'Freitext-Teil', null),
]
const statusText = deWorkshop.mechanic.taskDetail.parts.status

for (const viewport of [
  { name: '375', width: 375, height: 812 },
  { name: '1024', width: 1024, height: 768 },
]) {
  test.describe(`Mechanic part statuses (AUT-1480, ${viewport.name}px)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test('all four statuses and a status-less line have their own badge, no "Unbekannt"', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      await mockApis(page, () => detail(lines, false))
      await new AutoCorePage(page, '').navigate(`/mechanic/tasks/${TASK_ID}`)

      await expect(page.getByText('Ölfilter')).toBeVisible()
      for (const label of [statusText.PENDING_PICK, statusText.STAGED, statusText.CONSUMED, statusText.CANCELLED, statusText.NONE]) {
        await expect(page.getByText(label, { exact: true })).toBeVisible()
      }
      await expect(page.getByText('Unbekannt', { exact: true })).toHaveCount(0)
      await expect(page.getByText(statusText.CANCELLED, { exact: true })).toHaveClass(/line-through/)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
      expect(problems, 'console, page and request errors').toEqual([])
      await testInfo.attach(`mechanic-part-statuses-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  })
}
