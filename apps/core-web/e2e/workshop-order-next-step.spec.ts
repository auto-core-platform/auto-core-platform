import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockWorkshopOrderDetail } from './utils/workshop-order-page-mocks'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2720 / AUT-4032: the footer of the work order offers the next step as its one main action and says in a few words
 * what the order waits for. Screenshots at 1440, 1280 and 375.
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
  const checkIn = scenario.checkInCompleted
    ? { id: 'ci-1', workshop_order_id: ORDER_ID, status: 'COMPLETED', completed_at: '2026-12-16T07:45:00.000Z' }
    : null
  await mockWorkshopOrderDetail(page, {
    id: ORDER_ID,
    orderNumber: 'WO-2026-0007',
    status: scenario.status,
    tasks: tasks(scenario.taskStatus),
    checkIn,
    estimates: scenario.estimates,
  })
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

const mainAction = (page: Page) => page.getByTestId('workshop-order-main-action')
const reason = (page: Page) => page.locator('#workshop-order-main-reason')
const footerShot = (page: Page) => page.locator('#order-checkout').screenshot()

/** One main action, on phones a 44 px target, and nothing wider than the screen. */
async function expectOneMainAction(page: Page) {
  const action = mainAction(page).locator('a, button')
  await expect(action).toHaveCount(1)
  if ((page.viewportSize()?.width ?? 1440) < 768) {
    await expect.poll(async () => (await action.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  }
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(fits, 'page scrolls horizontally').toBe(true)
}

test.describe('AUT-2720: next step in the work order footer', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN the check-in is open THEN the main action leads there (${viewport.name})`, async ({ page }, testInfo) => {
      const { errors, open } = await openOrder(page, viewport)
      await mockOrder(page, { status: 'INTAKE', taskStatus: 'IN_PROGRESS', checkInCompleted: false })
      await open()

      await expect(mainAction(page).getByRole('link', { name: 'Fahrzeugannahme' })).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}/check-in`)
      await expectOneMainAction(page)
      await expect(page.locator('[data-action-id="workOrder.checkIn"]')).toHaveCount(1)
      await testInfo.attach(`aut2720-next-step-check-in-open-de-${viewport.name}`, { body: await footerShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN work runs although the check-in is open THEN a notice leads back to it (${viewport.name})`, async ({ page }, testInfo) => {
      const { errors, open } = await openOrder(page, viewport)
      await mockOrder(page, { status: 'IN_PROGRESS', taskStatus: 'IN_PROGRESS', checkInCompleted: false })
      await open()

      const notices = page.getByTestId('document-notices')
      await expect(notices).toContainText('Fahrzeugannahme noch offen')
      await expect(notices.getByRole('link', { name: 'Annahme abschließen' })).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}/check-in`)
      await expect(mainAction(page).getByRole('button', { name: 'Fertigmelden' })).toBeVisible()
      await expectOneMainAction(page)
      await testInfo.attach(`aut2720-notice-check-in-open-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN the estimate waits for approval THEN the footer says so and opens the estimate (${viewport.name})`, async ({ page }, testInfo) => {
      const { errors, open } = await openOrder(page, viewport)
      const sentAt = new Date(Date.now() - 2 * 3_600_000 - 60_000).toISOString()
      await mockOrder(page, { status: 'IN_PROGRESS', taskStatus: 'IN_PROGRESS', checkInCompleted: true, estimates: [sentEstimate(sentAt)] })
      await open()

      await expect(reason(page)).toHaveText('Wartet auf Freigabe vom Kunden')
      const link = mainAction(page).getByRole('link', { name: 'Freigabe öffnen' })
      await expect(link).toHaveAttribute('href', /#estimate-version-1$/)
      await expectOneMainAction(page)
      await testInfo.attach(`aut2720-next-step-approval-pending-de-${viewport.name}`, { body: await footerShot(page), contentType: 'image/png' })
      await link.click()
      await expect(page.getByTestId('estimate-version-1')).toBeInViewport()
      expect(errors).toEqual([])
    })

    test(`WHEN all tasks are done THEN the main action is the billing (${viewport.name})`, async ({ page }, testInfo) => {
      const { errors, open } = await openOrder(page, viewport)
      await mockOrder(page, { status: 'IN_PROGRESS', taskStatus: 'DONE', checkInCompleted: true })
      await open()

      await expect(mainAction(page).getByRole('button', { name: 'Abrechnung' })).toBeVisible()
      await expectOneMainAction(page)
      await expect(reason(page)).toHaveCount(0)
      await testInfo.attach(`aut2720-next-step-ready-for-billing-de-${viewport.name}`, { body: await footerShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN the order is cancelled THEN there is no main action and the footer says why', async ({ page }, testInfo) => {
    const { errors, open } = await openOrder(page, VIEWPORTS[1])
    await mockOrder(page, { status: 'CANCELLED', taskStatus: 'IN_PROGRESS', checkInCompleted: true })
    await open()
    await expect(reason(page)).toHaveText('Auftrag ist storniert')
    await expect(mainAction(page).locator('a, button')).toHaveCount(0)
    await testInfo.attach('aut2720-next-step-cancelled-none-de-1280', { body: await footerShot(page), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
