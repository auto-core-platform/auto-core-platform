import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2720: the "Nächster Schritt" line under the work order header: what happens next, since when, and one secondary
 * action. The page keeps exactly one primary action in the footer. Screenshots at 1440, 1280 and 375.
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-next-step'
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]

function version(sentAt: string) {
  return {
    id: 'v1',
    version: 1,
    status: 'SENT',
    sent_at: sentAt,
    valid_from: sentAt,
    valid_until: null,
    total_net: null,
    total_tax: null,
    total_gross: '216.00',
    snapshot_sha256: null,
    legal_text_version: null,
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
  }
}

const sentEstimate = (sentAt: string) => ({
  id: 'est-head-1',
  workshop_order_id: ORDER_ID,
  estimate_number: 'KV-2026-0004',
  year: 2026,
  created_at: sentAt,
  versions: [version(sentAt)],
  overrun_warning: null,
  current_total_gross: null,
  deviation_pct: null,
  deviates: false,
  send_enabled: false,
  overrun_threshold_pct: '15.00',
})

const tasks = (status: 'DONE' | 'IN_PROGRESS') => [
  { id: 'TASK-1', title: 'Ölwechsel mit Inspektion', done: status === 'DONE', status, lineItems: [], mechanicNotes: '' },
  { id: 'TASK-2', title: 'Bremsflüssigkeit wechseln', done: status === 'DONE', status, lineItems: [], mechanicNotes: '' },
]

interface Scenario {
  status: string
  taskStatus: 'DONE' | 'IN_PROGRESS'
  checkInCompleted: boolean
  estimates?: unknown[]
}

async function mockOrder(page: Page, scenario: Scenario) {
  const empty = { data: [] }
  const stubs: Array<[string | RegExp, unknown]> = [
    ['/api/me/sites', []],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ['/api/settings/catalog-providers', empty],
    [/\/api\/vehicles\/[^/]+\/notices/, empty],
    ['/api/purchase-orders/capped-count', { count: 0, isCapped: false }],
    [/\/api\/workshop-orders\/[^/]+\/(tyre-measurements|measurements)/, empty],
    ['/api/vehicles/pickerl-due', empty],
    ['/api/vehicle-stock/gewaehrleistung-due', empty],
  ]
  for (const [matcher, body] of stubs) {
    await page.route(AutoCorePage.apiRouteMatcher(matcher), (route) => route.fulfill({ status: 200, json: body }))
  }
  for (const matcher of [
    /\/api\/workshop-orders\/inspection-device-sources/,
    /\/api\/workshop\/orders\/[^/]+\/mechanic-findings/,
    /\/api\/finance\/settings/,
    /\/api\/vehicles\/[^/]+\/inspection-records/,
    /\/api\/tyre-sets\/by-vehicle\//,
    /\/api\/saved-views/,
    /\/api\/vehicles\/[^/]+(\?.*)?$/,
    /\/api\/workshop\/orders\/[^/]+\/communications/,
  ]) {
    await page.route(matcher, (route) => route.fulfill({ status: 200, json: { data: [] } }))
  }
  const checkIn = scenario.checkInCompleted
    ? { id: 'ci-1', workshop_order_id: ORDER_ID, status: 'COMPLETED', completed_at: '2026-12-16T07:45:00.000Z' }
    : null
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(checkIn) }),
  )
  const order = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-0007',
    status: scenario.status,
    tasks: tasks(scenario.taskStatus),
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ status: 200, json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, json: { data: scenario.estimates ?? [] } }),
  )
  await page.route(/\/api\/workshop\/estimates\/v\d+(\?.*)?$/, (route) => route.fulfill({ status: 200, json: version(new Date().toISOString()) }))
}

async function openOrder(page: Page, viewport: (typeof VIEWPORTS)[number]) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  const errors = trackErrors(page)
  return {
    errors,
    open: async () => {
      await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
      await expect(page.getByRole('heading', { name: 'WO-2026-0007' })).toBeVisible()
    },
  }
}

/** One line, above the progress steps, and the page still has one primary action in the footer. */
async function expectLineAboveProgress(page: Page) {
  const line = page.getByTestId('order-next-step')
  await expect(line).toHaveCount(1)
  const lineBox = (await line.boundingBox())!
  const progressBox = (await page.getByTestId('order-progress').boundingBox())!
  expect(lineBox.y + lineBox.height).toBeLessThanOrEqual(progressBox.y + 1)
  await expect(page.locator('[data-action-id="workOrder.checkout"], [data-action-id="workOrder.checkIn"]')).toHaveCount(1)
  await expect(line.locator('[data-action-id]')).toHaveCount(0)
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(fits, 'page scrolls horizontally').toBe(true)
  // Phones and tablets below 768px: the line's action is a 44px touch target.
  const action = line.getByTestId('next-step-action')
  if ((page.viewportSize()?.width ?? 1440) < 768 && (await action.count()) > 0) {
    expect((await action.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  return line
}

const headerShot = (page: Page) => page.locator('header').filter({ hasText: 'WO-2026-0007' }).screenshot()

test.describe('AUT-2720: next step line in the work order header', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN the check-in is open THEN the line asks to complete it and links there (${viewport.name})`, async ({ page }, testInfo) => {
      const { errors, open } = await openOrder(page, viewport)
      await mockOrder(page, { status: 'INTAKE', taskStatus: 'IN_PROGRESS', checkInCompleted: false })
      await open()

      const line = await expectLineAboveProgress(page)
      await expect(line).toContainText('Fahrzeugannahme abschließen')
      await expect(line.getByRole('link', { name: 'Annahme fortsetzen' })).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}/check-in`)
      await expect(page.locator('[data-action-id="workOrder.checkIn"]')).toHaveCount(1)
      await testInfo.attach(`aut2720-next-step-check-in-open-de-${viewport.name}`, { body: await headerShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN the estimate waits for approval THEN the line shows the waiting time and opens the estimate (${viewport.name})`, async ({ page }, testInfo) => {
      const { errors, open } = await openOrder(page, viewport)
      const sentAt = new Date(Date.now() - 2 * 3_600_000 - 60_000).toISOString()
      await mockOrder(page, { status: 'IN_PROGRESS', taskStatus: 'IN_PROGRESS', checkInCompleted: true, estimates: [sentEstimate(sentAt)] })
      await open()

      const line = await expectLineAboveProgress(page)
      await expect(line).toContainText('Wartet auf Freigabe vom Kunden, seit 2 Std.')
      await expect(line.getByTestId('next-step-since')).toHaveAttribute('title', /\d{2}\.\d{2}\.\d{4}/)
      await expect(line.getByRole('link', { name: 'KVA öffnen' })).toHaveAttribute('href', /#estimate-version-1$/)
      await expect(page.locator('[data-action-id="workOrder.checkout"]')).toHaveCount(1)
      await testInfo.attach(`aut2720-next-step-approval-pending-de-${viewport.name}`, { body: await headerShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN all tasks are done THEN the line jumps to billing in the footer (${viewport.name})`, async ({ page }, testInfo) => {
      const { errors, open } = await openOrder(page, viewport)
      await mockOrder(page, { status: 'IN_PROGRESS', taskStatus: 'DONE', checkInCompleted: true })
      await open()

      const line = await expectLineAboveProgress(page)
      await expect(line).toContainText('Alle Aufgaben erledigt')
      await line.getByRole('link', { name: 'Zum Abrechnen' }).click()
      await expect(page.locator('[data-action-id="workOrder.checkout"]')).toBeFocused()
      await expect(page.locator('#order-checkout')).toBeInViewport()
      await expect(page.locator('[data-action-id="workOrder.checkout"]')).toHaveCount(1)
      // Back to the top for the header close-up.
      await page.getByRole('heading', { name: 'WO-2026-0007' }).scrollIntoViewIfNeeded()
      await testInfo.attach(`aut2720-next-step-ready-for-billing-de-${viewport.name}`, { body: await headerShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN the order is invoiced THEN there is no next-step line', async ({ page }, testInfo) => {
    const { errors, open } = await openOrder(page, VIEWPORTS[1])
    await mockOrder(page, { status: 'INVOICED', taskStatus: 'DONE', checkInCompleted: true })
    await open()
    await expect(page.getByTestId('order-next-step')).toHaveCount(0)
    await expect(page.getByTestId('order-progress')).toBeVisible()
    await testInfo.attach('aut2720-next-step-invoiced-none-de-1280', { body: await headerShot(page), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
