import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2499: the status badge of the order header opens a menu that dispatches to the existing actions (billing,
 * cancel). Blocked entries say why; read-only roles get a plain badge; the server keeps the final say.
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

function mockOrder(page: Page, scenario: Scenario) {
  return mockWorkshopOrderDetail(page, {
    id: ORDER_ID,
    orderNumber: ORDER_NUMBER,
    status: scenario.status,
    tasks: task(scenario.taskStatus),
    cancel: scenario.cancel,
  })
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
    test(`WHEN an advisor clicks the badge THEN only the allowed steps are offered (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockOrder(page, { status: 'INTAKE', taskStatus: 'NOT_STARTED' })
      await open(page, viewport)

      const { trigger, menu } = await openMenu(page)
      if (viewport.width < 768) expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      // Billing follows the same registry action as Cmd+K; the check-in is the main action of the page.
      await expect(menu.getByTestId('order-status-item-workOrder.checkout')).not.toHaveAttribute('aria-disabled', 'true')
      await expect(menu.getByTestId('order-status-item-workOrder.cancel')).not.toHaveAttribute('aria-disabled', 'true')
      await expect(menu.getByRole('menuitem')).toHaveCount(2)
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
      await dialog.getByRole('radio', { name: 'Kunde abgesagt' }).click()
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
    await expect(cancel.getByTestId('order-status-item-reason')).toHaveText('Begonnen: „Arbeit abbrechen“')
    // AUT-3202: the way out the reason names is offered in the same menu.
    await expect(menu.getByTestId('order-status-item-workOrder.abort')).not.toHaveAttribute('aria-disabled', 'true')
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
    await page.getByRole('alertdialog').getByRole('radio', { name: 'Kunde abgesagt' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Stornieren' }).click()

    const toast = page.getByText('Dieser Auftrag kann nicht mehr storniert werden.')
    await expect(toast).toBeVisible()
    await expect(page.locator('[data-sonner-toast]').first()).toHaveCSS('opacity', '1')
    expect(cancelCalls).toEqual(['POST'])
    await expect(page.getByTestId('order-status-trigger')).toBeVisible()
    await testInfo.attach('aut2499-status-cancel-refused-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the old slot is taken on take-back THEN new times are offered and the picked one is booked (AUT-3915)', async ({ page }, testInfo) => {
    await mockOrder(page, { status: 'INTAKE', taskStatus: 'NOT_STARTED' })
    // Registered after the shared mocks, so these answer first.
    const accepted = createMockWorkshopOrder({ id: ORDER_ID, order_number: ORDER_NUMBER, status: 'INTAKE', tasks: task('NOT_STARTED') })
    let current: Record<string, unknown> = { ...accepted, intakeUndoOffered: true }
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ status: 200, json: current }))
    const posted: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/intake-undo`), (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ status: 200, json: { available: true, block: null } })
      const body = route.request().postDataJSON() as { slot?: unknown }
      posted.push(body)
      if (!body.slot) return route.fulfill({ status: 409, json: { code: 'WORKSHOP_BAY_OCCUPIED', message: 'taken' } })
      current = { ...accepted, status: 'SCHEDULED' }
      return route.fulfill({ status: 200, json: current })
    })
    const slot = { bayId: 'bay-2', bayName: 'Bühne 2', startAt: '2030-01-08T07:00:00Z', endAt: '2030-01-08T09:00:00Z' }
    await page.route(/\/api\/workshop\/planner\/slots/, (route) =>
      route.fulfill({ status: 200, json: { timezone: 'Europe/Vienna', durationMinutes: 120, workdayMinutes: 480, hasMore: false, slots: [slot] } }),
    )
    await open(page, VIEWPORTS[1])

    const { menu } = await openMenu(page)
    await menu.getByTestId('order-status-item-workOrder.intakeUndo').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Neue Zeit wählen')
    const pick = dialog.getByRole('button', { name: /Bühne 2/ })
    await expect.poll(async () => Math.round((await pick.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await testInfo.attach('aut3915-intake-undo-new-time-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await pick.click()

    await expect(dialog).toHaveCount(0)
    await expect(header(page)).toContainText('Geplant')
    expect(posted).toEqual([{}, { slot: { bayId: slot.bayId, startAt: slot.startAt, endAt: slot.endAt } }])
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
