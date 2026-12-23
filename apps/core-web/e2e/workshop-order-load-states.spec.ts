import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockScopeContextHandshake } from './utils/cursor-list-mock'
import { createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors, type ExpectedApiError } from './utils/track-errors'

/**
 * AUT-4020: the order page says "existiert nicht" only for a real "not found". A server error or a lost connection
 * offers "Erneut laden"; an order of another allowed site names it and offers the switch. The API is mocked; which
 * sites it names is covered by apps/core-api/test/workshop-order-other-site.e2e-spec.ts.
 */
const ORDER_ID = 'order-wien-1'
const ORDER_PATH = `/api/workshop/orders/${ORDER_ID}`
const NOT_EXISTING = /existiert nicht|does not exist/
const PLACEHOLDER = 'Teile, Kunden, Fahrzeuge, Aufträge…'
const SITES = [
  { id: 'e2e-site-id', code: 'G', name: 'Graz', legalEntityId: 'le-1' },
  { id: 'site-wien', code: 'W', name: 'Wien', legalEntityId: 'le-1' },
]
const DESKTOP = { width: 1280, height: 800 }
const PHONE = { width: 375, height: 812 }

const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0070', status: 'INTAKE' })

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const notFound = (body: Record<string, unknown> = {}) =>
  json({ statusCode: 404, code: 'HTTP_404', message: `Workshop order ${ORDER_ID} not found`, ...body }, 404)

const AT_OTHER_SITE = { code: 'WORKSHOP_ORDER_AT_OTHER_SITE', siteId: 'site-wien', siteName: 'Wien' }

async function mockApi(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
}

/** `answer` decides each read of the order; the reads the loaded page makes next are empty. */
async function openOrder(page: Page, answer: Parameters<Page['route']>[1]) {
  await mockScopeContextHandshake(page)
  await mockApi(page, '/api/me/sites', SITES)
  await mockApi(page, '/api/saved-views', [])
  await page.route(/\/api\/stock-transfers\/open-steps/, (route) => route.fulfill(json({ incoming: 0, outgoing: 0 })))
  await mockApi(page, '/api/workshop/resources', { mechanics: [], bays: [] })
  await mockApi(page, `${ORDER_PATH}/warranty-claims`, { data: [] })
  await mockApi(page, `${ORDER_PATH}/estimates`, { data: [] })
  await mockApi(page, `${ORDER_PATH}/communications`, { data: [] })
  await page.route(AutoCorePage.apiRouteMatcher(ORDER_PATH), answer)
  await page.goto(`/workshop/orders/${ORDER_ID}`)
}

async function attach(page: Page, name: string) {
  await test.info().attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectTouchTarget(page: Page, name: string) {
  const box = (await page.getByRole('button', { name }).boundingBox())!
  expect(box.height).toBeGreaterThanOrEqual(44)
}

const FAILURES = [
  { title: 'the server answers 500', name: 'server-error', fail: (route: Parameters<Parameters<Page['route']>[1]>[0]) => route.fulfill(json({ statusCode: 500, message: 'boom' }, 500)) },
  { title: 'the network is gone', name: 'network-error', fail: (route: Parameters<Parameters<Page['route']>[1]>[0]) => route.abort() },
]

for (const failure of FAILURES) {
  for (const viewport of [DESKTOP, PHONE]) {
    test(`WHEN ${failure.title} at ${viewport.width}px THEN the page offers "Erneut laden", never "existiert nicht", and reloading shows the order`, async ({ page }) => {
      await page.setViewportSize(viewport)
      let healthy = false
      await openOrder(page, (route) => (healthy ? route.fulfill(json(order)) : failure.fail(route)))

      await expect(page.getByText('Konnte nicht geladen werden')).toBeVisible()
      await expect(page.getByText(NOT_EXISTING)).toHaveCount(0)
      await expect(page.getByRole('link', { name: 'Zurück zu Werkstattaufträgen' })).toBeVisible()
      if (viewport.width === 375) {
        await expectTouchTarget(page, 'Erneut laden')
        await expectNoPageScroll(page)
      }
      await attach(page, `order-${failure.name}-de-${viewport.width}`)

      healthy = true
      await page.getByRole('button', { name: 'Erneut laden' }).click()
      await expect(page.getByRole('heading', { level: 1, name: /WO-2026-0070/ })).toBeVisible()
    })
  }
}

/** The order is not found while Graz is active; after the switch request it is read at Wien. */
async function openWienOrderAtGraz(page: Page, expected: ExpectedApiError) {
  const state = { switched: false }
  const errors = trackErrors(page, expected)
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
    state.switched = true
    await page.evaluate(() => window.localStorage.setItem('e2e-active-site-id', 'site-wien'))
    await route.fulfill(json({ activeSiteId: 'site-wien' }))
  })
  await openOrder(page, (route) => route.fulfill(state.switched ? json(order) : notFound(AT_OTHER_SITE)))
  return errors
}

const OTHER_SITE_404: ExpectedApiError = { status: 404, urlSuffix: ORDER_PATH }

for (const viewport of [DESKTOP, PHONE]) {
  test(`WHEN the order belongs to Wien and Graz is active at ${viewport.width}px THEN the page names Wien and one click shows the order there`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const errors = await openWienOrderAtGraz(page, OTHER_SITE_404)

    await expect(page.getByText('Auftrag am Standort Wien')).toBeVisible()
    await expect(page.getByText('Dieser Auftrag gehört zum Standort Wien.')).toBeVisible()
    await expect(page.getByText(NOT_EXISTING)).toHaveCount(0)
    if (viewport.width === 375) {
      await expectTouchTarget(page, 'Zu Wien wechseln')
      await expectNoPageScroll(page)
    }
    await attach(page, `order-other-site-de-${viewport.width}`)
    // Only the order's own 404 so far. The loaded order page then reads panels this spec does not mock.
    expect(errors).toEqual([])

    await page.getByRole('button', { name: 'Zu Wien wechseln' }).click()
    await expect(page.getByRole('heading', { level: 1, name: /WO-2026-0070/ })).toBeVisible()
    await attach(page, `order-other-site-switched-de-${viewport.width}`)
    expect(errors.filter((error) => error.startsWith('pageerror') || error.includes(`${ORDER_PATH} `) || error.endsWith(ORDER_PATH))).toEqual([])
  })
}

test('WHEN Strg+K is opened on an order of Wien THEN "Zu Wien wechseln" is offered there and switches', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  const errors = await openWienOrderAtGraz(page, OTHER_SITE_404)
  await expect(page.getByRole('button', { name: 'Zu Wien wechseln' })).toBeVisible()
  expect(errors).toEqual([])

  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByPlaceholder(PLACEHOLDER)).toBeVisible()
  const option = page.getByRole('option', { name: /Zu Wien wechseln/ })
  await expect(option).toBeVisible()
  await attach(page, 'order-other-site-palette-de-1280')
  await option.click()

  await expect(page.getByRole('heading', { level: 1, name: /WO-2026-0070/ })).toBeVisible()
})

test('WHEN the order belongs to a site without access THEN the page only says "nicht gefunden"', async ({ page }) => {
  await page.setViewportSize(DESKTOP)
  const errors = trackErrors(page, OTHER_SITE_404)
  await openOrder(page, (route) => route.fulfill(notFound()))

  await expect(page.getByText('Der gewählte Werkstattauftrag existiert nicht.')).toBeVisible()
  await expect(page.getByRole('button', { name: /wechseln|Erneut laden/ })).toHaveCount(0)
  await expect(page.getByText('Wien', { exact: true })).toHaveCount(0)
  await attach(page, 'order-not-found-de-1280')
  expect(errors).toEqual([])
})

test.describe('English', () => {
  test('WHEN the UI is English THEN the other-site state is translated', async ({ page }) => {
    await page.setViewportSize(DESKTOP)
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await openWienOrderAtGraz(page, OTHER_SITE_404)

    await expect(page.getByText('This order belongs to Wien.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Switch to Wien' })).toBeVisible()
    await attach(page, 'order-other-site-en-1280')
  })
})
