import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2499: the status badge of the order header opens a menu that dispatches to the existing actions (check-in,
 * billing, cancel). Blocked entries say why; read-only roles get a plain badge; the server keeps the final say.
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-status-menu'
const ORDER_NUMBER = 'WO-2026-0071'
const VIEWPORTS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]

const task = (status: 'NOT_STARTED' | 'IN_PROGRESS') => [
  { id: 'TASK-1', title: 'Ölwechsel mit Inspektion', done: false, status, lineItems: [], mechanicNotes: '' },
]

interface Scenario {
  status: string
  taskStatus: 'NOT_STARTED' | 'IN_PROGRESS'
  cancel?: { status: number; body: unknown }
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
    /\/api\/workshop\/orders\/[^/]+\/estimates/,
  ]) {
    await page.route(matcher, (route) => route.fulfill({ status: 200, json: { data: [] } }))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: 'null' }),
  )
  const build = (status: string) =>
    createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status, tasks: task(scenario.taskStatus) })
  let current = build(scenario.status)
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ status: 200, json: current }))
  const cancelCalls: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/cancel`), (route) => {
    cancelCalls.push(route.request().method())
    if (scenario.cancel) return route.fulfill({ status: scenario.cancel.status, json: scenario.cancel.body })
    current = build('CANCELLED')
    return route.fulfill({ status: 200, json: current })
  })
  return { cancelCalls }
}

async function open(page: Page, viewport: (typeof VIEWPORTS)[number]) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NUMBER })).toBeVisible()
}

const header = (page: Page) => page.locator('header').filter({ hasText: ORDER_NUMBER })

async function openMenu(page: Page) {
  const trigger = page.getByTestId('order-status-trigger')
  await trigger.click()
  const menu = page.getByTestId('order-status-menu')
  await expect(menu).toBeVisible()
  return { trigger, menu }
}

test.describe('AUT-2499: status menu in the work order header', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN an advisor clicks the badge THEN only the allowed steps are offered, blocked ones say why (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockOrder(page, { status: 'INTAKE', taskStatus: 'NOT_STARTED' })
      await open(page, viewport)

      const { trigger, menu } = await openMenu(page)
      if (viewport.width < 768) expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await expect(menu.getByTestId('order-status-item-check-in')).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}/check-in`)
      const billing = menu.getByTestId('order-status-item-workOrder.checkout')
      await expect(billing).toHaveAttribute('aria-disabled', 'true')
      await expect(billing.getByTestId('order-status-item-reason')).toHaveText('Aufgaben noch offen')
      await expect(menu.getByTestId('order-status-item-workOrder.cancel')).not.toHaveAttribute('aria-disabled', 'true')
      await expect(menu.getByRole('menuitem')).toHaveCount(3)
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
      expect(fits, 'page scrolls horizontally').toBe(true)
      await testInfo.attach(`aut2499-status-menu-intake-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN the advisor cancels via the badge THEN the order and the badge change (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { cancelCalls } = await mockOrder(page, { status: 'INTAKE', taskStatus: 'NOT_STARTED' })
      await open(page, viewport)

      const { menu } = await openMenu(page)
      await menu.getByTestId('order-status-item-workOrder.cancel').click()
      const dialog = page.getByRole('alertdialog')
      await expect(dialog).toContainText('Auftrag stornieren?')
      await testInfo.attach(`aut2499-status-cancel-confirm-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: 'Stornieren' }).click()

      await expect(header(page)).toContainText('Storniert')
      await expect(page.getByTestId('order-status-trigger')).toHaveCount(0)
      expect(cancelCalls).toEqual(['POST'])
      await testInfo.attach(`aut2499-status-cancelled-de-${viewport.name}`, { body: await header(page).screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN work has started THEN cancel is disabled with a visible reason and sends nothing', async ({ page }, testInfo) => {
    const { cancelCalls } = await mockOrder(page, { status: 'IN_PROGRESS', taskStatus: 'IN_PROGRESS' })
    await open(page, VIEWPORTS[0])

    const { menu } = await openMenu(page)
    const cancel = menu.getByTestId('order-status-item-workOrder.cancel')
    await expect(cancel).toHaveAttribute('aria-disabled', 'true')
    await expect(cancel.getByTestId('order-status-item-reason')).toHaveText('Arbeit hat begonnen')
    await cancel.click({ force: true })
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    expect(cancelCalls).toEqual([])
    await testInfo.attach('aut2499-status-cancel-blocked-work-started-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the server refuses the cancel THEN the mapped error shows and the status stays', async ({ page }, testInfo) => {
    const { cancelCalls } = await mockOrder(page, {
      status: 'INTAKE',
      taskStatus: 'NOT_STARTED',
      cancel: { status: 409, body: { code: 'WORKSHOP_ORDER_NOT_CANCELLABLE', message: 'Work on this order has already started.' } },
    })
    await open(page, VIEWPORTS[0])

    const { menu } = await openMenu(page)
    await menu.getByTestId('order-status-item-workOrder.cancel').click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).click()

    await expect(page.getByText('Dieser Auftrag kann nicht mehr storniert werden.')).toBeVisible()
    expect(cancelCalls).toEqual(['POST'])
    await expect(page.getByTestId('order-status-trigger')).toBeVisible()
    await testInfo.attach('aut2499-status-cancel-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the role may only read THEN the badge is not clickable', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
    await mockOrder(page, { status: 'INTAKE', taskStatus: 'NOT_STARTED' })
    await open(page, VIEWPORTS[0])

    await expect(header(page)).toContainText('Annahme')
    await expect(page.getByTestId('order-status-trigger')).toHaveCount(0)
    await testInfo.attach('aut2499-status-badge-read-only-de-1280', { body: await header(page).screenshot(), contentType: 'image/png' })
  })
})
