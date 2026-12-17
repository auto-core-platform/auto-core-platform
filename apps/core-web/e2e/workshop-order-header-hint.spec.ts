import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockVehicle, createMockWorkshopOrder } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-2721: the work order header shows at most ONE hint (priority: blocking catalog problem, then online request).
 * Every hint stays visible at its home place: loaner in the facts bar, catalog banners on top of the repair tasks,
 * online request and open check-in in the "Auftragsinfo" card. Screenshots at 1440, 1280 and 375.
 */
test.use({ deviceScaleFactor: 2 })

const ORDER_ID = 'order-header-hint'
const ORDER_NUMBER = 'WO-2026-0021'
const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const PART_HIT = {
  externalId: 'ext-1',
  sourceSystem: 'TECDOC',
  name: 'Bremsscheibe vorne',
  articleNumber: 'BS-100',
  brandLabel: 'Brembo',
  unitPrice: 59.9,
  oemNumbers: ['1K0615301'],
  hitToken: 'hit-1',
}

const ONLINE_REQUEST = {
  receivedAt: '2026-12-05T09:30:00.000Z',
  appointmentTypeName: '§57a-Begutachtung',
  message: 'Bitte bis Freitag fertig',
  vehicleLabel: 'Skoda Octavia 2019',
}

const tasks = [
  { id: 'TASK-1', title: 'Ölwechsel mit Inspektion', done: false, status: 'IN_PROGRESS', lineItems: [], mechanicNotes: '' },
]

async function mockOrder(page: Page, options: { onlineRequest: boolean }) {
  const empty = { data: [] }
  const stubs: Array<[string | RegExp, unknown]> = [
    ['/api/me/sites', []],
    ['/api/workshop/resources', { mechanics: [], bays: [] }],
    ['/api/settings/catalog-providers', { oemConcerns: [] }],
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
  // The check-in is not completed: the order has an open check-in.
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) => route.fulfill(json(createMockVehicle({ id: 'veh-123', make_brand_id: 'brand-skoda', identity_input_fingerprint: 'fp-1', identity_resolved_at: '2026-01-01T10:00:00.000Z' } as never))))
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/external/assembly-groups'), (route) => route.fulfill(json({ groups: [] })))
  // The original-parts catalog fails: the search falls back to the aftermarket catalog (a blocking catalog problem).
  await page.route(AutoCorePage.apiRouteMatcher('/api/catalog/external/search'), (route) =>
    route.fulfill(
      json({
        concern: 'PARTS',
        sourceUsed: 'AFTERMARKET',
        oemStatus: 'ERROR',
        fallbackRequired: false,
        fallbackReason: 'ERROR',
        retryOemAvailable: false,
        items: [PART_HIT],
      }),
    ),
  )
  const order = createMockWorkshopOrder({
    id: ORDER_ID,
    order_number: ORDER_NUMBER,
    status: 'IN_PROGRESS',
    customer: createMockCustomer({ first_name: 'Susi', last_name: 'Sorglos' }),
    tasks,
  })
  Object.assign(order, { customer_id: 'cust-1', onlineBookingRequest: options.onlineRequest ? ONLINE_REQUEST : null })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill({ status: 200, json: order }))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
}

async function openOrder(page: Page, viewport: (typeof VIEWPORTS)[number]) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  await expect(page.getByRole('heading', { name: ORDER_NUMBER })).toBeVisible()
}

/** Runs a parts search whose original-parts catalog fails, so the catalog banner appears on top of the tasks. */
async function searchPartsWithFailingCatalog(page: Page) {
  await page.locator('[data-workshop-task-row="true"]').filter({ hasText: 'Ölwechsel mit Inspektion' }).first().click()
  await page.getByTestId('open-fitment-search-button').first().click()
  const dialog = page.getByRole('dialog')
  await page.getByTestId('fitment-search-input-parts').fill('Bremse')
  await expect(dialog.getByTestId('fitment-search-parts-result')).toContainText(PART_HIT.name)
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await expect(page.getByTestId('catalog-source-banner-parts')).toBeVisible()
}

const header = (page: Page) => page.locator('header').filter({ hasText: ORDER_NUMBER })

/** At most one hint in the header: none of the other hints (or their home components) is rendered there. */
async function expectOnlyOneHeaderHint(page: Page, kind: 'CATALOG_BLOCKING' | 'ONLINE_REQUEST') {
  const head = header(page)
  const hint = head.getByTestId('order-header-hint')
  await expect(hint).toHaveCount(1)
  await expect(hint).toHaveAttribute('data-hint-kind', kind)
  for (const testId of ['order-online-request', 'order-check-in-open', 'order-loaner-actions', 'catalog-source-banners', 'catalog-source-banner-parts']) {
    await expect(head.getByTestId(testId)).toHaveCount(0)
  }
  await expect(head.getByRole('button', { name: 'Ersatzwagen buchen' })).toHaveCount(0)
  await expect(head.getByTestId('order-next-step')).toHaveCount(1)
  return hint
}

/** Hints at their home places: nothing disappeared. */
async function expectHintsAtHome(page: Page, options: { catalog: boolean; onlineRequest: boolean }) {
  const aside = page.getByRole('complementary', { name: 'Auftragsumfeld' })
  const info = aside.locator('#order-info')
  await expect(info).toContainText('Auftragsinfo')
  const checkIn = info.getByTestId('order-check-in-open')
  await expect(checkIn).toContainText('Fahrzeugannahme')
  await expect(checkIn).toContainText('Offen')
  await expect(checkIn.getByRole('link', { name: 'Annahme fortsetzen' })).toHaveAttribute('href', `/workshop/orders/${ORDER_ID}/check-in`)
  if (options.onlineRequest) await expect(info.getByTestId('order-online-request')).toContainText('Online-Anfrage vom 05. Dez. 2026')
  else await expect(page.getByTestId('order-online-request')).toHaveCount(0)
  const facts = page.getByTestId('document-facts')
  await expect(facts.getByTestId('order-loaner-fact')).toContainText('Keiner')
  await expect(facts.getByRole('button', { name: 'Ersatzwagen buchen' })).toBeVisible()
  const taskCard = page.locator('#order-repair-tasks')
  if (options.catalog) await expect(taskCard.getByTestId('catalog-source-banner-parts')).toBeVisible()
  else await expect(page.getByTestId('catalog-source-banner-parts')).toHaveCount(0)
}

async function expectNoSidewaysScroll(page: Page) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(fits, 'page scrolls horizontally').toBe(true)
}

/** Phones and tablets below 768px: every new action is a 44px touch target. */
async function expectTouchTargets(page: Page, hint: ReturnType<typeof header>) {
  if ((page.viewportSize()?.width ?? 1440) >= 768) return
  const targets = [
    hint,
    page.getByTestId('order-check-in-open').getByRole('link'),
    page.getByTestId('document-facts').getByRole('button', { name: 'Ersatzwagen buchen' }),
  ]
  for (const target of targets) {
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
}

test.describe('AUT-2721: one hint in the work order header', () => {
  for (const viewport of VIEWPORTS) {
    test(`WHEN all four hints apply THEN the header shows only the catalog pointer and each hint sits at its home place (${viewport.name})`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockOrder(page, { onlineRequest: true })
      await openOrder(page, viewport)

      // Before the search: online request wins over the open check-in and the missing loaner.
      await expectOnlyOneHeaderHint(page, 'ONLINE_REQUEST')
      await searchPartsWithFailingCatalog(page)

      // All four apply: open check-in, online request, no loaner (bookable), blocking catalog problem.
      await page.evaluate(() => window.scrollTo(0, 0))
      const hint = await expectOnlyOneHeaderHint(page, 'CATALOG_BLOCKING')
      await expect(hint).toContainText('Katalogsuche eingeschränkt · Zu den Aufgaben')
      await expectHintsAtHome(page, { catalog: true, onlineRequest: true })
      await expectNoSidewaysScroll(page)
      await expectTouchTargets(page, hint)

      // The next-step line and the hint stack: line above hint, both inside the header, nothing overlaps.
      const lineBox = (await header(page).getByTestId('order-next-step').boundingBox())!
      const hintBox = (await hint.boundingBox())!
      expect(lineBox.y + lineBox.height).toBeLessThanOrEqual(hintBox.y + 1)
      await testInfo.attach(`aut2721-header-hint-all-four-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      if (viewport.name === '375') {
        await testInfo.attach('aut2721-header-hint-header-de-375', { body: await header(page).screenshot(), contentType: 'image/png' })
      }

      // The pointer jumps to the repair tasks card, where the catalog banner sits on top.
      await hint.click()
      const taskCard = page.locator('#order-repair-tasks')
      await expect(taskCard).toBeInViewport()
      await taskCard.getByTestId('catalog-source-banners').evaluate((element) => element.scrollIntoView({ block: 'center' }))
      await testInfo.attach(`aut2721-header-hint-catalog-home-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('WHEN only the online request applies THEN the header points to the order info, where the request sits (1280)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockOrder(page, { onlineRequest: true })
    await openOrder(page, VIEWPORTS[1])

    const hint = await expectOnlyOneHeaderHint(page, 'ONLINE_REQUEST')
    await expect(hint).toContainText('Über Online-Buchung angelegt · Zur Auftragsinfo')
    await expectHintsAtHome(page, { catalog: false, onlineRequest: true })
    await hint.click()
    await expect(page.locator('#order-info')).toBeInViewport()
    await testInfo.attach('aut2721-header-hint-online-request-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN no hint applies THEN the header has no hint and no empty gap, the facts still show the loaner (375)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockOrder(page, { onlineRequest: false })
    await openOrder(page, VIEWPORTS[2])

    await expect(header(page).getByTestId('order-header-hint')).toHaveCount(0)
    const rows = header(page).getByTestId('document-header-rows')
    // The empty meta block is display:none (empty:hidden), so it leaves no gap; every other row takes space.
    const visibleHeights = await rows
      .locator('> *')
      .evaluateAll((children) => children.filter((child) => getComputedStyle(child).display !== 'none').map((child) => (child as HTMLElement).offsetHeight))
    expect(visibleHeights.length).toBe(2)
    expect(visibleHeights.every((height) => height > 0), 'a row of the header is empty').toBe(true)
    await expect(header(page).getByTestId('order-next-step')).toHaveCount(1)
    await expectHintsAtHome(page, { catalog: false, onlineRequest: false })
    await expectNoSidewaysScroll(page)
    await testInfo.attach('aut2721-header-hint-none-de-375', { body: await header(page).screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
