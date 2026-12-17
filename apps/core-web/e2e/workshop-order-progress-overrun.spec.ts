import { test, expect, type Locator, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockWorkshopOrder } from './utils/mock-factories'

/**
 * Scrolls the element to the middle of the screen and checks nothing (sticky footer, phone navigation) lies on top of
 * it, so its screenshot shows it. `toContainText` alone passes for a covered element.
 */
async function expectUncovered(locator: Locator) {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center', inline: 'nearest' }))
  const uncovered = await locator.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const points = [
      [box.left + box.width / 2, box.top + 2],
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.left + box.width / 2, box.bottom - 2],
    ]
    return points.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y)
      return hit !== null && (element === hit || element.contains(hit))
    })
  })
  expect(uncovered, 'element is covered by sticky chrome').toBe(true)
}
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2719: Kostenrahmen, order progress, "Über Freigabe" hint in the footer and the work order layout (header, facts bar,
 * main and context column, task table, footer with the one primary action). Screenshots at 375, 1280 and 1440 with a
 * device scale factor of 2: whole layouts with `fullPage`, close-ups with `locator.screenshot()`.
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-progress'
const SENT_AT = '2026-12-01T08:05:00.000Z'
const VALID_UNTIL = '2026-12-24T08:05:00.000Z'

function version(n: number, status: 'SENT' | 'DRAFT' | 'APPROVED') {
  const sent = status !== 'DRAFT'
  return {
    id: `v${n}`,
    version: n,
    status,
    sent_at: sent ? SENT_AT : null,
    valid_from: sent ? SENT_AT : null,
    valid_until: sent ? VALID_UNTIL : null,
    total_net: null,
    total_tax: null,
    total_gross: sent ? '216.00' : null,
    snapshot_sha256: null,
    legal_text_version: null,
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: null,
    pdf_generation_error: null,
  }
}

function estimate(
  versions: ReturnType<typeof version>[],
  overrun: Record<string, unknown> | null = null,
  frame: { current_total_gross: string | null; deviation_pct: string | null; deviates: boolean } = { current_total_gross: null, deviation_pct: null, deviates: false },
) {
  return {
    id: 'est-head-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0004',
    year: 2026,
    created_at: '2026-12-01T08:00:00.000Z',
    versions,
    overrun_warning: overrun,
    ...frame,
    send_enabled: false,
    overrun_threshold_pct: '15.00',
  }
}

type Line = { id: string; type: 'PART' | 'LABOR' | 'FEE'; itemNo?: string; description: string; qty: number; unitPrice: number; standardAw?: number }

/**
 * Two tasks whose net sum matches the Kostenrahmen: 225,00 net is 270,00 gross at 20 % (current total of the over-threshold
 * scenarios), 189,00 net is 226,80 gross (under-threshold scenario).
 */
function orderTasks(net: 225 | 189) {
  const inspection: Line[] = [
    { id: 'l-oil', type: 'PART', itemNo: 'OIL-5W30', description: 'Motoröl 5W-30, 5 l', qty: 1, unitPrice: 54 },
    { id: 'l-filter', type: 'PART', itemNo: 'FLT-0412', description: 'Ölfilter', qty: 1, unitPrice: 21 },
    { id: 'l-work', type: 'LABOR', description: 'Ölwechsel mit Inspektion', qty: 1, unitPrice: 80, standardAw: 1 },
  ]
  const brakes: Line[] =
    net === 225
      ? [
          { id: 'l-fluid', type: 'PART', itemNo: 'BRF-DOT4', description: 'Bremsflüssigkeit DOT 4', qty: 1, unitPrice: 15 },
          { id: 'l-brake-work', type: 'LABOR', description: 'Bremsflüssigkeit wechseln', qty: 0.5, unitPrice: 80, standardAw: 0.5 },
          { id: 'l-disposal', type: 'FEE', description: 'Entsorgung Altöl', qty: 1, unitPrice: 15 },
        ]
      : [
          { id: 'l-fluid', type: 'PART', itemNo: 'BRF-DOT4', description: 'Bremsflüssigkeit DOT 4', qty: 1, unitPrice: 19 },
          { id: 'l-disposal', type: 'FEE', description: 'Entsorgung Altöl', qty: 1, unitPrice: 15 },
        ]
  return [
    { id: 'TASK-1', title: 'Ölwechsel mit Inspektion', done: true, status: 'DONE', lineItems: inspection, mechanicNotes: '' },
    { id: 'TASK-2', title: 'Bremsflüssigkeit wechseln', done: false, status: 'IN_PROGRESS', lineItems: brakes, mechanicNotes: '' },
  ]
}

interface MockOrderOptions {
  net?: 225 | 189
  checkIn?: 'none' | 'completed'
  extras?: Record<string, unknown>
}

async function mockOrder(page: Page, estimates: ReturnType<typeof estimate>[], status: string, options: MockOrderOptions = {}) {
  // Shell and side-panel reads this flow does not care about get an empty answer.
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
  const checkIn =
    options.checkIn === 'completed'
      ? { id: 'ci-1', workshop_order_id: ORDER_ID, status: 'COMPLETED', completed_at: '2026-12-16T07:45:00.000Z' }
      : null
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(checkIn) }),
  )
  const order = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: 'WO-2026-0003',
    status,
    tasks: orderTasks(options.net ?? 225),
    ...options.extras,
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill({ status: 200, json: order }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, json: { data: estimates } }),
  )
  await page.route(/\/api\/workshop\/estimates\/v\d+(\?.*)?$/, (route) => route.fulfill({ status: 200, json: version(1, 'SENT') }))
}

const OVERRUN = {
  total_over_threshold: true,
  new_work_lines: false,
  approved_total_gross: '216.00',
  current_total_gross: '270.00',
  threshold_pct: '15.00',
  new_line_count: 0,
  detected_at: '2026-12-02T08:00:00.000Z',
  notified_at: null,
  notified_channel: null,
  notified_amount_gross: null,
  customer_reaction: null,
  note: null,
  requires_customer_notice: true,
}

const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]

const OVERRUN_TOLD = { ...OVERRUN, notified_at: '2026-12-03T08:00:00.000Z', notified_amount_gross: '270.00', requires_customer_notice: false }

const FACTS = {
  pickup_promised_at: '2026-12-16T15:30:00.000Z',
  loanerBooking: {
    id: 'lb-1',
    status: 'HANDED_OVER',
    plannedFrom: '2026-12-16T07:00:00.000Z',
    plannedTo: '2026-12-16T16:00:00.000Z',
    loanerVehicleId: 'lv-1',
    displayName: 'VW Polo',
    vehicleMake: 'VW',
    vehicleModel: 'Polo',
    vehiclePlate: 'W-ERS 12',
    loanerVehicleStatus: 'ON_LOAN',
  },
}

async function open(page: Page, viewport: (typeof VIEWPORTS)[number]) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  const errors = trackErrors(page)
  return errors
}

async function openOrder(page: Page) {
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: 'WO-2026-0003' })).toBeVisible()
}

/** Elements that reach past the right edge of the screen: empty while the page does not scroll horizontally. */
async function overflowing(page: Page) {
  return page.evaluate(() => {
    const limit = window.innerWidth
    return [...document.querySelectorAll('main *')]
      .filter((el) => el.getBoundingClientRect().right > limit + 1 && getComputedStyle(el).position !== 'fixed')
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} [${(el.textContent ?? '').slice(0, 30)}] right=${Math.round(el.getBoundingClientRect().right)}`)
  })
}

/** True when no part of the page is wider than the screen: no horizontal scrolling at any width. */
async function fitsWidth(page: Page) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  return fits || (await overflowing(page))
}

/**
 * The whole page in one image. The app scrolls inside its shell, so the viewport is first grown to the content height:
 * the sidebar and the sticky footer then sit at the page edges instead of in the middle of the capture.
 */
async function fullPageShot(page: Page) {
  const width = page.viewportSize()!.width
  const height = await page.evaluate(() => Math.max(...[...document.querySelectorAll('*')].map((el) => el.scrollHeight)))
  await page.setViewportSize({ width, height: Math.min(Math.max(height, 600), 4000) })
  await page.waitForTimeout(300)
  return page.screenshot({ fullPage: true })
}

test.describe('AUT-2719: order progress and overrun hint', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN the order is in progress THEN the header marks "In Bearbeitung" as the current step (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, [], 'IN_PROGRESS')
      await openOrder(page)

      const progress = page.getByRole('list', { name: 'Auftragsfortschritt' })
      await expect(progress.getByRole('listitem')).toHaveText(['Geplant', 'Annahme', 'In Bearbeitung', 'Abgeschlossen', 'Verrechnet'])
      await expect(progress.locator('[aria-current="step"]')).toHaveText('In Bearbeitung')
      expect(await fitsWidth(page), "elements past the screen edge").toBe(true)
      await testInfo.attach(`aut2719-order-progress-in-progress-de-${viewport.name}`, {
        body: await page.locator('header').filter({ hasText: 'WO-2026-0003' }).screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test(`WHEN the order is cancelled THEN the header shows no stepper (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, [], 'CANCELLED')
      await openOrder(page)
      await expect(page.getByTestId('order-progress')).toHaveCount(0)
      await testInfo.attach(`aut2719-order-progress-cancelled-de-${viewport.name}`, {
        body: await page.locator('header').filter({ hasText: 'WO-2026-0003' }).screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test(`WHEN the order is above the approved amount and the customer is not told THEN the footer warns and billing stays enabled (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, [estimate([version(1, 'APPROVED')], OVERRUN, { current_total_gross: '270.00', deviation_pct: '25.0', deviates: true })], 'COMPLETED')
      await openOrder(page)

      const footer = page.locator('#order-checkout')
      await expect(footer.getByTestId('checkout-net')).toContainText('225,00')
      await expect(footer.getByTestId('checkout-vat-20')).toContainText('45,00')
      await expect(footer.getByTestId('checkout-gross')).toContainText('270,00')
      await expect(footer.getByTestId('checkout-overrun-hint')).toContainText('Über Freigabe')
      await expect(footer.getByTestId('checkout-overrun-hint')).toContainText('54,00')
      await expect(footer.getByTestId('checkout-overrun-hint')).toContainText('brutto')
      await expect(footer.getByRole('button', { name: /Abrechnung/ })).toBeEnabled()
      await testInfo.attach(`aut2719-footer-overrun-hint-de-${viewport.name}`, { body: await footer.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN the customer was told THEN the footer shows no hint (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, [estimate([version(1, 'APPROVED')], OVERRUN_TOLD, { current_total_gross: '270.00', deviation_pct: '25.0', deviates: false })], 'COMPLETED')
      await openOrder(page)
      const footer = page.locator('#order-checkout')
      await expect(footer.getByRole('button', { name: /Abrechnung/ })).toBeVisible()
      await expect(footer.getByTestId('checkout-overrun-hint')).toHaveCount(0)
      await testInfo.attach(`aut2719-footer-overrun-hint-notified-de-${viewport.name}`, { body: await footer.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN no estimate is approved THEN the Kostenrahmen shows one line and no numbers (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, [estimate([version(1, 'SENT')])], 'IN_PROGRESS')
      await openOrder(page)
      const none = page.getByTestId('cost-frame-none')
      await expect(none).toHaveText('Noch kein KVA freigegeben')
      await expect(page.getByTestId('cost-frame')).toHaveCount(0)
      await expectUncovered(none)
      await testInfo.attach(`aut2719-cost-frame-no-approval-de-${viewport.name}`, { body: await none.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  const approved = [version(1, 'APPROVED')]
  const FRAMES = [
    { name: 'under-threshold', net: 189 as const, frame: { current_total_gross: '226.80', deviation_pct: '5.0', deviates: false }, overrun: null, tone: 'neutral', text: '10,80' },
    { name: 'over-threshold', net: 225 as const, frame: { current_total_gross: '270.00', deviation_pct: '25.0', deviates: true }, overrun: OVERRUN, tone: 'warning', text: '54,00' },
    {
      name: 'customer-notified',
      net: 225 as const,
      frame: { current_total_gross: '270.00', deviation_pct: '25.0', deviates: false },
      overrun: OVERRUN_TOLD,
      tone: 'neutral',
      text: '54,00',
    },
  ]
  for (const viewport of VIEWPORTS) {
    for (const scenario of FRAMES) {
      test(`WHEN an estimate is approved and the order is ${scenario.name} THEN the Kostenrahmen shows ${scenario.tone} difference (${viewport.name})`, async ({ page }, testInfo) => {
        const errors = await open(page, viewport)
        await mockOrder(page, [estimate(approved, scenario.overrun, scenario.frame)], 'IN_PROGRESS', { net: scenario.net })
        await openOrder(page)

        const frame = page.getByTestId('cost-frame')
        await expect(frame).toBeVisible()
        await expect(frame.getByTestId('cost-frame-approved')).toContainText('216,00')
        await expect(frame.getByTestId('cost-frame-current')).toContainText(scenario.frame.current_total_gross.replace('.', ','))
        await expect(frame.getByTestId('cost-frame-difference')).toContainText(scenario.text)
        await expect(frame.getByTestId('cost-frame-difference')).toHaveAttribute('data-tone', scenario.tone)
        // The frame and the footer state the same current total.
        await expect(page.locator('#order-checkout').getByTestId('checkout-gross')).toContainText(scenario.frame.current_total_gross.replace('.', ','))
        // The footer hint uses the same numbers: above the approval from the first cent until the customer is told.
        const hint = page.locator('#order-checkout').getByTestId('checkout-overrun-hint')
        if (scenario.name === 'customer-notified') await expect(hint).toHaveCount(0)
        else await expect(hint).toContainText(scenario.text)
        await expectUncovered(frame.getByTestId('cost-frame-difference'))
        await expectUncovered(frame.getByTestId('cost-frame-current'))
        await testInfo.attach(`aut2719-cost-frame-${scenario.name}-de-${viewport.name}`, { body: await frame.screenshot(), contentType: 'image/png' })
        expect(errors).toEqual([])
      })
    }
  }
})

test.describe('AUT-2719: work order layout', () => {
  const OVER = [estimate(approvedVersions(), OVERRUN, { current_total_gross: '270.00', deviation_pct: '25.0', deviates: true })]

  function approvedVersions() {
    return [version(1, 'APPROVED')]
  }

  for (const viewport of VIEWPORTS) {
    test(`WHEN the order is in progress THEN header, facts bar, main and context column, task table and the one primary action show (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, OVER, 'IN_PROGRESS', { checkIn: 'completed', extras: FACTS })
      await openOrder(page)

      // Header: status, "Kunde · Fahrzeug · Kennzeichen", only secondary actions.
      const header = page.locator('header').filter({ hasText: 'WO-2026-0003' })
      await expect(header.getByRole('button', { name: 'Jobkarte drucken' })).toBeVisible()
      await expect(header.locator('[data-action-id="workOrder.checkIn"], [data-action-id="workOrder.checkout"]')).toHaveCount(0)
      // Facts bar: only the facts the order has.
      const facts = page.getByTestId('document-facts')
      await expect(facts).toContainText('Im Haus seit')
      await expect(facts).toContainText('Abholung zugesagt')
      await expect(facts).toContainText('Ersatzwagen')
      await expect(facts).toContainText('VW Polo')
      // Main column: reported issue, estimate with Kostenrahmen, repair tasks. Context column: order info, customer, notes.
      const main = page.getByTestId('document-main')
      const aside = page.getByRole('complementary', { name: 'Auftragsumfeld' })
      await expect(main.getByText('Gemeldetes Problem', { exact: true })).toBeVisible()
      await expect(main.getByTestId('cost-frame')).toBeVisible()
      await expect(main.getByRole('table', { name: 'Reparaturaufgaben' })).toBeVisible()
      await expect(aside.getByText('Auftragsinfo', { exact: true })).toBeVisible()
      await expect(aside.getByText('Kundeninfo', { exact: true })).toBeVisible()
      await expect(aside.getByText('Interne Notizen', { exact: true })).toBeVisible()
      const mainBox = (await main.boundingBox())!
      const asideBox = (await aside.boundingBox())!
      if (viewport.width >= 1280) {
        // Context column on the right of the main column.
        expect(asideBox.x).toBeGreaterThan(mainBox.x + mainBox.width - 1)
        expect(asideBox.width).toBeLessThanOrEqual(360)
      } else {
        // Below the main column on a phone.
        expect(asideBox.y).toBeGreaterThan(mainBox.y + mainBox.height - 1)
      }
      // Task table: columns, one row per task, the status picker and the net amount per task.
      const table = main.getByRole('table', { name: 'Reparaturaufgaben' })
      if (viewport.width >= 1280) {
        // A visible table, also at 1280 with the sidebar open: the header row is laid out, not only kept for readers.
        await expect(table.getByRole('columnheader')).toHaveText(['Aufgabe', 'Soll-Zeit', 'Teile', 'Status', 'Netto'])
        const headerBox = (await table.getByRole('columnheader', { name: 'Soll-Zeit' }).boundingBox())!
        expect(headerBox.height).toBeGreaterThan(1)
        expect(headerBox.width).toBeGreaterThan(1)
        await expect(table.locator('thead')).toHaveCSS('display', 'table-header-group')
      }
      await expect(page.getByTestId('task-net-TASK-1')).toContainText('155,00')
      await expect(page.getByTestId('task-net-TASK-2')).toContainText('70,00')
      // Exactly one primary action on the page, in the footer.
      const footer = page.locator('#order-checkout')
      await expect(footer.getByRole('button', { name: 'Abrechnung' })).toBeVisible()
      await expect(page.locator('[data-action-id="workOrder.checkout"]')).toHaveCount(1)
      await expect(page.locator('[data-action-id="workOrder.checkIn"]')).toHaveCount(0)
      expect(await fitsWidth(page), "elements past the screen edge").toBe(true)
      await testInfo.attach(`aut2719-layout-order-in-progress-de-${viewport.name}`, { body: await fullPageShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN a task is expanded THEN its line editor shows below the row (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, OVER, 'IN_PROGRESS', { checkIn: 'completed', extras: FACTS })
      await openOrder(page)

      const toggle = page.getByRole('button', { name: 'Ölwechsel mit Inspektion', exact: true })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      const details = page.getByTestId('task-details-TASK-1')
      await expect(details).toBeVisible()
      await expect(details.getByText('Motoröl 5W-30, 5 l').first()).toBeVisible()
      // Every line's quantity and unit price lie inside the editor without sideways scrolling, also on a phone.
      const editor = details.locator('[data-workshop-task-editor]')
      const editorBox = (await editor.boundingBox())!
      const prices = details.getByRole('textbox', { name: /^Einzelpreis für Position/ })
      expect(await prices.count()).toBeGreaterThan(0)
      for (const price of await prices.all()) {
        const box = (await price.boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(editorBox.x - 1)
        expect(box.x + box.width).toBeLessThanOrEqual(editorBox.x + editorBox.width + 1)
      }
      const scrollsSideways = await editor.locator('[role="region"]').evaluate((region) => region.scrollWidth > region.clientWidth + 1)
      expect(scrollsSideways, 'line table scrolls sideways').toBe(false)
      expect(await fitsWidth(page), "elements past the screen edge").toBe(true)
      await testInfo.attach(`aut2719-layout-task-expanded-de-${viewport.name}`, { body: await fullPageShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })

    test(`WHEN the check-in is still open THEN the footer offers Fahrzeugannahme as the one primary action (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = await open(page, viewport)
      await mockOrder(page, [], 'INTAKE')
      await openOrder(page)

      const footer = page.locator('#order-checkout')
      await expect(footer.getByTestId('workshop-order-check-in-link')).toHaveText('Fahrzeugannahme')
      await expect(page.getByTestId('workshop-order-check-in-link')).toHaveCount(1)
      await expect(footer.getByRole('button', { name: 'Abrechnung' })).toHaveCount(0)
      await expect(page.locator('header').filter({ hasText: 'WO-2026-0003' }).getByRole('link', { name: 'Fahrzeugannahme' })).toHaveCount(0)
      // AUT-2721: the facts bar has only the loaner fact ("Keiner" with the booking), no arrival and no pickup.
      await expect(page.getByTestId('document-facts')).toContainText('Keiner')
      await expect(page.getByTestId('document-facts')).not.toContainText('Im Haus seit')
      expect(await fitsWidth(page), "elements past the screen edge").toBe(true)
      await testInfo.attach(`aut2719-layout-check-in-open-de-${viewport.name}`, { body: await fullPageShot(page), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }
})
