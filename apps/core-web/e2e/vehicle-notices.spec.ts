import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockCustomer, createMockListResponse, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { watchForErrors } from './utils/vehicle-purchase-mocks'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { controlsShorterThan44, expectNoPageScroll } from './utils/phone-layout'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { openOrderNotices } from './utils/workshop-order-page'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import { openVehicleServiceOrder } from './helpers/vehicle-detail-actions'

/** AUT-642: vehicle notices panel, "Offene Aktionen" list and the campaign banner with its quick action. */
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-notices', make: 'Skoda', model: 'Octavia', plate: 'W-642QA' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

const campaign = {
  id: 'notice-campaign',
  vehicle_id: vehicle.id,
  type: 'CAMPAIGN',
  title: 'Synthetic airbag inflator campaign',
  body: null,
  status: 'OPEN',
  due_date: null,
  due_mileage: null,
  external_ref: 'SYN-CAMP-1',
  source: 'LEGACY_IMPORT',
  resolved_at: null,
  workshop_order_id: null,
  workshop_order_number: null,
  createdAt: '2020-01-01T00:00:00.000Z',
  updatedAt: '2020-01-01T00:00:00.000Z',
}
const warning = { ...campaign, id: 'notice-warning', type: 'WARNING', title: 'Customer owes a deposit', external_ref: null }

async function mockJson(page: Page, path: string, body: unknown, status = 200) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function mockVehicle(page: Page) {
  await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
}

/** Answers the side requests of every page (sites, saved views, scope handshake) so error tracking sees only real failures. */
async function mockPageChrome(page: Page) {
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', { data: [] })
  await ensureDefaultScopeContextHandshake(page)
}

/** React catches render errors in its error boundary without a console error: assert the order page really rendered. */
async function expectOrderPageRendered(page: Page, orderNumber: string) {
  // A query that resolves late can still crash the page: let it settle before checking.
  await page.waitForLoadState('networkidle')
  await expect(page.getByText(orderNumber).first()).toBeVisible()
  await expect(page.getByText(deCommon.errorBoundary.unexpectedTitle)).toHaveCount(0)
}

/** Console errors, page errors and failed (>= 400) API responses of the open-campaigns flow. */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/vehicle-notices/open')) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

/** Background reads this flow does not care about answer 200, so error tracking stays meaningful. Register first: later routes win. */
async function stubBackgroundApi(page: Page) {
  await page.route('**/api/**', (route) => {
    const url = route.request().url()
    if (url.includes('/api/auth/scope-context')) return route.fulfill({ json: {} })
    if (route.request().method() !== 'GET') return route.fallback()
    if (url.includes('/api/saved-views')) return route.fulfill({ json: { data: [] } })
    if (url.includes('/finance/settings') || url.includes('/catalog-providers')) return route.fulfill({ json: {} })
    if (url.includes('/measurements?')) return route.fulfill({ json: { data: [], meta: { page: 1, limit: 50, total: 0, totalPages: 0 } } })
    if (url.includes('/workshop/resources')) return route.fulfill({ json: { mechanics: [], bays: [] } })
    if (url.includes('/api/me/sites') || url.includes('/api/tyre-sets/')) return route.fulfill({ json: [] })
    return route.fulfill({ json: { data: [] } })
  })
}

const OTHER_DEALER = deEnums.vehicleNoticeResolutionReason.OTHER_DEALER

/** Picks the mandatory reason of the resolve dialog and confirms with the given button. */
async function resolveWithReason(page: Page, confirmLabel: string) {
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: deVehicles.notices.resolveDialog.reason }).click()
  await page.getByRole('option', { name: OTHER_DEALER }).click()
  await dialog.getByRole('button', { name: confirmLabel }).click()
}

test.describe('Vehicle notices (AUT-642)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('375px: the notices panel lists open notices first and its actions are 44 px', async ({ page }, testInfo) => {
    await mockVehicle(page)
    await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [campaign, warning], open_count: 2 })
    await page.goto(`/vehicles/${vehicle.id}`)

    const panel = page.getByRole('heading', { name: deVehicles.notices.title }).locator('xpath=ancestor::*[contains(@class,"rounded")][1]')
    await expect(panel.getByText(campaign.title)).toBeVisible()
    await expect(panel.getByText(deEnums.vehicleNoticeType.CAMPAIGN)).toBeVisible()
    await expect(panel.getByRole('button', { name: deVehicles.notices.add })).toBeVisible()
    expect(await controlsShorterThan44(panel)).toEqual([])
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'vehicle-notices-panel-de-375')
  })

  test('375px: "Offene Aktionen" lists open campaigns and filters by campaign code', async ({ page }, testInfo) => {
    const seen: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      seen.push(route.request().url())
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ ...campaign, vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null } }],
          total: 1,
          page: 1,
          limit: 25,
        }),
      })
    })
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    await page.goto('/vehicles/open-campaigns')

    await expect(page.getByRole('heading', { name: deVehicles.openCampaigns.title })).toBeVisible()
    await expect(page.getByText(campaign.title)).toBeVisible()
    await page.getByLabel(deVehicles.openCampaigns.filters.code).fill('SYN-CAMP')
    await expect.poll(() => seen.some((url) => url.includes('external_ref=SYN-CAMP'))).toBe(true)
    expect(await controlsShorterThan44(page.getByTestId('open-campaigns-list'))).toEqual([])
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'open-campaigns-list-de-375')
  })

  test('375px: one call is recorded for two actions of a vehicle and shows on the row (AUT-3676)', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockPageChrome(page)
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    const recall = { ...campaign, id: 'notice-recall', type: 'RECALL', title: 'Synthetic brake recall', external_ref: 'SYN-RC-1' }
    let followUp: Record<string, unknown> | null = null
    const bodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) =>
      route.fulfill({
        json: {
          data: [{ ...recall, follow_up: followUp, vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null } }],
          total: 1,
          page: 1,
          limit: 25,
          actions: [],
          actions_total: 0,
        },
      }),
    )
    await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [recall, campaign], open_count: 2 })
    await mockJson(page, `/api/follow-ups/vehicle-notices/${recall.id}`, { data: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/follow-ups/vehicle-notices'), (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      bodies.push(route.request().postDataJSON())
      followUp = {
        id: 'entry-1',
        outcome: 'NO_ANSWER',
        status: 'IN_PROGRESS',
        note: 'Mailbox',
        actor_name: 'Alex Advisor',
        created_at: new Date().toISOString(),
        follow_up_on: null,
        is_current: true,
      }
      return route.fulfill({ status: 201, json: { data: [followUp] } })
    })
    await page.goto('/vehicles/open-campaigns')

    await page.getByRole('button', { name: deVehicles.followUp.action }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('checkbox', { name: new RegExp(campaign.title) }).click()
    await dialog.getByRole('combobox', { name: deVehicles.followUp.outcome }).click()
    await page.getByRole('option', { name: deVehicles.followUp.outcomes.NO_ANSWER }).click()
    await dialog.getByLabel(deVehicles.followUp.note).fill('Mailbox')
    await testInfo.attach('open-campaigns-follow-up-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: deCommon.actions.save }).click()

    await expect(dialog).toBeHidden()
    expect(bodies).toEqual([{ notice_ids: [recall.id, campaign.id], outcome: 'NO_ANSWER', note: 'Mailbox' }])
    await expect(page.getByTestId('open-campaign-follow-up')).toContainText('Alex Advisor')
    // The success toast slides in from the right: measure the layout once it is gone.
    await expect(page.getByText(deVehicles.followUp.saveSuccess)).toBeHidden({ timeout: 10_000 })
    expect(await controlsShorterThan44(page.getByTestId('open-campaigns-list'))).toEqual([])
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await page.getByTestId('open-campaign-follow-up').evaluate((element) => element.scrollIntoView({ block: 'center' }))
    await testInfo.attach('open-campaigns-follow-up-row-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('375px: "Offene Aktionen" marks stock and customer-less vehicles and filters by ownership', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockPageChrome(page)
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    const seen: string[] = []
    const row = (id: string, plate: string, inventory_role: string, customer_id: string | null) => ({
      ...campaign,
      id,
      vehicle: { id: `v-${id}`, make: 'Volkswagen', model: 'Golf', plate, vin: null, inventory_role, customer_id },
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      const url = route.request().url()
      seen.push(url)
      const rows = url.includes('ownership=STOCK')
        ? [row('stock', 'E12-2', 'NEW', null)]
        : [row('cust', 'W-1', 'CUSTOMER', 'c-1'), row('stock', 'E12-2', 'NEW', null), row('orphan', 'W-ERS1UA', 'CUSTOMER', null)]
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: rows, total: rows.length, page: 1, limit: 25, actions: [], actions_total: 0 }),
      })
    })
    await page.goto('/vehicles/open-campaigns')

    const badges = page.getByTestId('open-campaign-ownership')
    await expect(badges).toHaveText([deVehicles.openCampaigns.ownership.NEW, deVehicles.openCampaigns.ownership.noCustomer])
    await attach(page, testInfo, 'open-campaigns-ownership-badges-de-375')

    await page.getByLabel(deVehicles.openCampaigns.filters.ownership).selectOption('STOCK')
    await expect.poll(() => seen.some((url) => url.includes('ownership=STOCK'))).toBe(true)
    await expect(badges).toHaveText([deVehicles.openCampaigns.ownership.NEW])
    expect(errors).toEqual([])
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'open-campaigns-ownership-stock-filter-de-375')
  })

  test('375px: "Offene Aktionen" filters by a selected make with counts', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockPageChrome(page)
    const seen: string[] = []
    await mockJson(page, '/api/vehicle-notices/open/makes', {
      data: [
        { key: 'SKODA', label: 'Skoda', count: 3 },
        { key: 'VOLKSWAGEN', label: 'Volkswagen', count: 27 },
      ],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      seen.push(route.request().url())
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ ...campaign, vehicle: { id: vehicle.id, make: 'Škoda', model: 'Octavia', plate: 'W-642QA', vin: null } }],
          total: 1,
          page: 1,
          limit: 25,
        }),
      })
    })
    await page.goto('/vehicles/open-campaigns')

    await page.getByRole('combobox', { name: deVehicles.openCampaigns.filters.make }).click()
    await expect(page.getByRole('option', { name: 'Volkswagen (27)' })).toBeVisible()
    // A full-page capture resizes the viewport and closes the open dropdown: capture the viewport instead.
    await testInfo.attach('open-campaigns-make-options-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('option', { name: 'Skoda (3)' }).click()

    await expect.poll(() => seen.some((url) => url.includes('make=SKODA'))).toBe(true)
    await expect(page.getByText('Škoda Octavia')).toBeVisible()
    expect(errors).toEqual([])
    await attach(page, testInfo, 'open-campaigns-make-selected-de-375')
  })

  test('375px: "Offene Aktionen" names the filter in the empty state and resets it', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockPageChrome(page)
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [{ key: 'SKODA', label: 'Skoda', count: 3 }] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      const hasCode = new URL(route.request().url()).searchParams.has('external_ref')
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: hasCode ? [] : [{ ...campaign, vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null } }], total: hasCode ? 0 : 1, page: 1, limit: 25 }),
      })
    })
    await page.goto('/vehicles/open-campaigns')
    await expect(page.getByText(campaign.title)).toBeVisible()
    await page.getByRole('combobox', { name: deVehicles.openCampaigns.filters.make }).click()
    await page.getByRole('option', { name: 'Skoda (3)' }).click()
    await page.getByLabel(deVehicles.openCampaigns.filters.code).fill('NOPE-1')

    await expect(page.getByText('Marke ‚Skoda‘ / Code ‚NOPE-1‘', { exact: false })).toBeVisible()
    await expect(page.getByText(deVehicles.openCampaigns.empty)).toHaveCount(0)
    await attach(page, testInfo, 'open-campaigns-filtered-empty-de-375')

    await page.getByRole('button', { name: deVehicles.openCampaigns.resetFilters }).click()
    await expect(page.getByLabel(deVehicles.openCampaigns.filters.code)).toHaveValue('')
    await expect(page.getByRole('combobox', { name: deVehicles.openCampaigns.filters.make })).toHaveText(
      deVehicles.openCampaigns.filters.allMakes,
    )
    await expect(page.getByText(campaign.title)).toBeVisible()
    expect(errors).toEqual([])
    await attach(page, testInfo, 'open-campaigns-filter-reset-de-375')
  })

  test('375px: "Offene Aktionen" switches to recalls with counts and keeps it after reload', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockPageChrome(page)
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    const seen: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      const url = route.request().url()
      seen.push(url)
      const type = new URL(url).searchParams.get('type')
      const total = type === 'RECALL' ? 4 : type === 'CAMPAIGN' ? 6 : 10
      const title = type === 'RECALL' ? 'Recall brake line' : campaign.title
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ ...campaign, type: type ?? 'CAMPAIGN', title, vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null } }],
          total,
          page: 1,
          limit: 25,
          actions: [],
          actions_total: 0,
        }),
      })
    })
    await page.goto('/vehicles/open-campaigns')

    const group = page.getByRole('group', { name: deVehicles.openCampaigns.typeFilter.label })
    await expect(group.getByRole('button', { name: 'Alle (10)' })).toBeVisible()
    await expect(group.getByRole('button', { name: 'Kampagnen (6)' })).toBeVisible()
    await group.getByRole('button', { name: 'Rückrufe (4)' }).click()
    await expect(page).toHaveURL(/type=RECALL/)
    await expect(page.getByText('Recall brake line')).toBeVisible()
    await expect(group.getByRole('button', { name: /Rückrufe/ })).toHaveAttribute('aria-pressed', 'true')
    expect(seen.some((url) => url.includes('type=RECALL') && url.includes('limit=25'))).toBe(true)
    expect(await controlsShorterThan44(group)).toEqual([])
    await attach(page, testInfo, 'open-campaigns-type-recalls-de-375')

    await page.reload()
    await expect(group.getByRole('button', { name: /Rückrufe/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('Recall brake line')).toBeVisible()
    await attach(page, testInfo, 'open-campaigns-type-recalls-reloaded-de-375')
    expect(errors).toEqual([])

    // Leave the list through the vehicle link, then go back: the type stays in the URL.
    await mockVehicle(page)
    await page.getByRole('link', { name: /Skoda Octavia/ }).first().click()
    await expect(page).toHaveURL(new RegExp(`/vehicles/${vehicle.id}`))
    await page.goBack()
    await expect(page).toHaveURL(/type=RECALL/)
    await expect(group.getByRole('button', { name: /Rückrufe/ })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('Recall brake line')).toBeVisible()
    await attach(page, testInfo, 'open-campaigns-type-recalls-back-de-375')
  })

  test('375px: "Offene Aktionen" shows the open order and adds the campaign to it', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockPageChrome(page)
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    const openOrder = { id: 'ws-open-9', order_number: 'WO-2026-0009', status: 'INTAKE' }
    const vehicleRef = { id: vehicle.id, make: 'Skoda', model: 'Fabia', plate: 'W-3301UA', vin: null }
    let planned = false
    let posted: unknown = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [
            {
              ...campaign,
              workshop_order_id: planned ? openOrder.id : null,
              workshop_order_number: planned ? openOrder.order_number : null,
              vehicle: vehicleRef,
              open_order: openOrder,
            },
          ],
          total: 1,
          page: 1,
          limit: 25,
        }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${openOrder.id}/notice-tasks`), (route) => {
      posted = route.request().postDataJSON()
      planned = true
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task-new' }) })
    })
    await page.goto('/vehicles/open-campaigns')

    const list = page.getByTestId('open-campaigns-list')
    const orderLink = list.getByRole('link', { name: /WO-2026-0009 \(Annahme\)/ })
    await expect(orderLink).toHaveAttribute('href', `/workshop/orders/${openOrder.id}`)
    expect(await controlsShorterThan44(list)).toEqual([])
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'open-campaigns-open-order-de-375')
    await list.getByRole('button', { name: deVehicles.openCampaigns.addToOrder }).click()

    await expect.poll(() => posted).toEqual({ notice_id: campaign.id })
    await expect(list.getByRole('link', { name: 'Geplant: Auftrag WO-2026-0009' })).toBeVisible()
    await expect(list.getByRole('button', { name: deVehicles.openCampaigns.addToOrder })).toHaveCount(0)
    await attach(page, testInfo, 'open-campaigns-added-to-order-de-375')
    expect(errors).toEqual([])
  })

  test('375px: "Offene Aktionen" adds the selected campaigns in one step and shows a failure', async ({ page }, testInfo) => {
    const errors = trackErrors(page, { status: 409, urlSuffix: '/api/workshop/orders/ws-b/notice-tasks' })
    await mockPageChrome(page)
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    const plannedKeys = new Set<string>()
    const rows = () => ['a', 'b', 'c'].map((key, index) => ({
      ...campaign,
      workshop_order_id: plannedKeys.has(key) ? `ws-${key}` : null,
      workshop_order_number: plannedKeys.has(key) ? `WO-${key}` : null,
      id: `notice-${key}`,
      title: `Synthetic campaign ${key}`,
      vehicle: { id: `veh-${key}`, make: 'Skoda', model: 'Fabia', plate: `W-${index}UA`, vin: null },
      open_order: index < 2 ? { id: `ws-${key}`, order_number: `WO-${key}`, status: 'IN_PROGRESS' } : null,
    }))
    const posts: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: rows(), total: 3, page: 1, limit: 25 }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/ws-b/notice-tasks'), (route) => {
      posts.push('b')
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: 'planned' }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/ws-a/notice-tasks'), (route) => {
      posts.push('a')
      plannedKeys.add('a')
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task-a' }) })
    })
    await page.goto('/vehicles/open-campaigns')

    await expect(page.getByRole('checkbox')).toHaveCount(3)
    await page.getByRole('button', { name: deVehicles.openCampaigns.selectAll }).click()
    await expect(page.getByRole('button', { name: 'Markierte hinzufügen (2)' })).toBeEnabled()
    await attach(page, testInfo, 'open-campaigns-bulk-selected-de-375')
    await page.getByRole('button', { name: 'Markierte hinzufügen (2)' }).click()

    await expect.poll(() => posts).toEqual(['a', 'b'])
    await expect(page.getByText('1 nicht hinzugefügt.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Geplant: Auftrag WO-a' })).toBeVisible()
    await attach(page, testInfo, 'open-campaigns-bulk-partial-failure-de-375')
    expect(errors).toEqual([])
  })

  test('375px: "Offene Aktionen" shows counters per action, filters by action and retrieves done cases', async ({ page }, testInfo) => {
    const seen: URL[] = []
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    const action = {
      external_ref: 'SYN-CAMP-1',
      type: 'CAMPAIGN',
      title: campaign.title,
      due_date: '2027-03-31',
      total: 25,
      open: 21,
      planned: 2,
      done: 1,
      dismissed: 1,
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      const url = new URL(route.request().url())
      seen.push(url)
      const done = url.searchParams.get('state') === 'DONE'
      const row = { ...campaign, status: done ? 'DONE' : 'OPEN', vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null } }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [row], total: done ? 1 : 23, page: 1, limit: 25, actions_total: 2, actions: [action, { ...action, external_ref: 'SYN-RC-2', type: 'RECALL', title: 'Synthetic recall', total: 3, open: 3, planned: 0, done: 0, dismissed: 0 }] }),
      })
    })
    await page.goto('/vehicles/open-campaigns')

    const card = page.getByTestId('open-campaigns-action').first()
    await expect(card).toContainText(`${deVehicles.openCampaigns.counts.total} 25`)
    await expect(card).toContainText(`${deVehicles.openCampaigns.counts.planned} 2`)
    await expect(page.getByTestId('open-campaigns-total')).toHaveText('Treffer: 23')
    expect(await controlsShorterThan44(page.getByTestId('open-campaigns-summary'))).toEqual([])
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'open-campaigns-summary-de-375')

    await card.click()
    await expect.poll(() => seen.some((url) => url.searchParams.get('action_ref') === 'SYN-CAMP-1')).toBe(true)
    await expect(card).toHaveAttribute('aria-pressed', 'true')

    await page.getByLabel(deVehicles.openCampaigns.filters.state).selectOption('DONE')
    await expect.poll(() => seen.some((url) => url.searchParams.get('state') === 'DONE')).toBe(true)
    await expect(page.getByTestId('open-campaigns-list').getByText(deVehicles.openCampaigns.states.DONE)).toBeVisible()
    await expect(page.getByTestId('open-campaigns-total')).toHaveText('Treffer: 1')
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'open-campaigns-action-done-filter-de-375')
  })

  test('375px: "Offene Aktionen" resolves a row and a selection without leaving the list', async ({
    page,
  }, testInfo) => {
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    const second = { ...campaign, id: 'notice-campaign-2', title: 'Synthetic second campaign' }
    const third = { ...campaign, id: 'notice-campaign-3', title: 'Synthetic third campaign' }
    const fourth = { ...campaign, id: 'notice-campaign-4', title: 'Synthetic fourth campaign' }
    let open = [campaign, second, third, fourth]
    const resolved: { id: string; body: unknown }[] = []
    const withVehicle = (notice: typeof campaign) => ({
      ...notice,
      vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null },
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: open.map(withVehicle), total: open.length, page: 1, limit: 25 }),
      }),
    )
    await page.route(new RegExp(`/api/vehicles/${vehicle.id}/notices/[^/]+/resolve$`), (route) => {
      const id = route.request().url().split('/notices/')[1]!.split('/')[0]!
      resolved.push({ id, body: route.request().postDataJSON() })
      open = open.filter((notice) => notice.id !== id)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id }) })
    })
    await page.goto('/vehicles/open-campaigns')
    await page.getByLabel(deVehicles.openCampaigns.filters.code).fill('SYN-CAMP')

    const list = page.getByTestId('open-campaigns-list')
    await expect(list.getByText(campaign.title)).toBeVisible()
    expect(await controlsShorterThan44(list)).toEqual([])
    await attach(page, testInfo, 'open-campaigns-row-actions-de-375')

    await list
      .getByRole('listitem')
      .filter({ hasText: campaign.title })
      .getByRole('button', { name: deVehicles.notices.markDone })
      .click()
    await expect(page.getByRole('heading', { name: deVehicles.notices.resolveDialog.title })).toBeVisible()
    await attach(page, testInfo, 'open-campaigns-resolve-dialog-de-375')
    await resolveWithReason(page, deVehicles.notices.resolveDialog.confirm)

    await expect(list.getByText(campaign.title)).toHaveCount(0)
    await expect(page).toHaveURL(/\/vehicles\/open-campaigns(\?code=SYN-CAMP)?$/)
    await expect(page.getByLabel(deVehicles.openCampaigns.filters.code)).toHaveValue('SYN-CAMP')
    expect(resolved).toEqual([
      { id: campaign.id, body: { status: 'DONE', workshop_order_id: null, resolution_reason: 'OTHER_DEALER' } },
    ])
    await attach(page, testInfo, 'open-campaigns-row-resolved-de-375')

    await list
      .getByRole('listitem')
      .filter({ hasText: second.title })
      .getByRole('button', { name: deVehicles.notices.dismiss })
      .click()
    await expect(page.getByRole('heading', { name: deVehicles.notices.resolveDialog.dismissTitle })).toBeVisible()
    await attach(page, testInfo, 'open-campaigns-dismiss-dialog-de-375')
    await resolveWithReason(page, deVehicles.notices.resolveDialog.dismissConfirm)
    await expect(list.getByText(second.title)).toHaveCount(0)
    expect(resolved[1]).toEqual({ id: second.id, body: { status: 'DISMISSED', resolution_reason: 'OTHER_DEALER' } })
    await attach(page, testInfo, 'open-campaigns-dismissed-de-375')

    await page.getByRole('button', { name: deVehicles.openCampaigns.selectAll }).click()
    await expect(page.getByText('2 ausgewählt')).toBeVisible()
    await page.getByRole('button', { name: deVehicles.openCampaigns.bulk.markDone }).click()
    await expect(
      page.getByRole('dialog').getByRole('combobox', { name: deVehicles.notices.resolveDialog.reason }),
    ).toBeVisible()
    await attach(page, testInfo, 'open-campaigns-bulk-reason-de-375')
    await resolveWithReason(page, deVehicles.notices.resolveDialog.confirm)

    await expect(page.getByText('Code ‚SYN-CAMP‘', { exact: false })).toBeVisible()
    expect(resolved.map((entry) => entry.id).sort()).toEqual([campaign.id, second.id, third.id, fourth.id].sort())
    await attach(page, testInfo, 'open-campaigns-bulk-resolved-de-375')
  })

  test('375px: "Offene Aktionen" keeps the page and updates the page counter after resolving', async ({
    page,
  }, testInfo) => {
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    let open = Array.from({ length: 51 }, (_, index) => ({
      ...campaign,
      id: `notice-paged-${index + 1}`,
      title: `Synthetic paged campaign ${index + 1}`,
    }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      const pageNumber = Number(new URL(route.request().url()).searchParams.get('page') ?? '1')
      const data = open.slice((pageNumber - 1) * 25, pageNumber * 25).map((notice) => ({
        ...notice,
        vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null },
      }))
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data, total: open.length, page: pageNumber, limit: 25 }),
      })
    })
    await page.route(new RegExp(`/api/vehicles/${vehicle.id}/notices/[^/]+/resolve$`), (route) => {
      const id = route.request().url().split('/notices/')[1]!.split('/')[0]!
      open = open.filter((notice) => notice.id !== id)
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id }) })
    })
    await page.goto('/vehicles/open-campaigns')

    await expect(page.getByText('Seite 1 von 3')).toBeVisible()
    await page.getByRole('button', { name: deVehicles.openCampaigns.next }).click()
    await page.getByRole('button', { name: deVehicles.openCampaigns.next }).click()
    await expect(page.getByText('Seite 3 von 3')).toBeVisible()
    await expect(page.getByText('Synthetic paged campaign 51')).toBeVisible()

    await page.getByRole('button', { name: deVehicles.notices.markDone }).click()
    await resolveWithReason(page, deVehicles.notices.resolveDialog.confirm)

    await expect(page.getByText('Seite 2 von 2')).toBeVisible()
    await expect(page.getByText('Synthetic paged campaign 26')).toBeVisible()
    await attach(page, testInfo, 'open-campaigns-page-clamped-de-375')

    await page.getByRole('button', { name: deVehicles.notices.markDone }).first().click()
    await resolveWithReason(page, deVehicles.notices.resolveDialog.confirm)
    await expect(page.getByText('Seite 2 von 2')).toBeVisible()
    await expect(page.getByText('Synthetic paged campaign 26')).toHaveCount(0)
    await attach(page, testInfo, 'open-campaigns-page-kept-de-375')
  })

  test('375px: "Offene Aktionen" shows no resolve actions to read-only roles', async ({ page }, testInfo) => {
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'DEMO'))
    await mockJson(page, '/api/vehicle-notices/open', {
      data: [
        { ...campaign, vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null } },
      ],
      total: 1,
      page: 1,
      limit: 25,
    })
    await page.goto('/vehicles/open-campaigns')

    await expect(page.getByText(campaign.title)).toBeVisible()
    await expect(page.getByRole('button', { name: deVehicles.notices.markDone })).toHaveCount(0)
    await expect(page.getByRole('button', { name: deVehicles.notices.dismiss })).toHaveCount(0)
    await expect(page.getByRole('checkbox')).toHaveCount(0)
    await attach(page, testInfo, 'open-campaigns-read-only-de-375')
  })

  test('375px: "Offene Aktionen" shows due date, remaining time and overdue marking (Vienna day)', async ({ page }, testInfo) => {
    // 06.12.2026 23:30 UTC is already 07.12.2026 in Vienna: 15.11. is 22 days overdue, 31.03.2027 is 114 days away.
    await page.clock.setFixedTime(new Date('2026-12-06T23:30:00Z'))
    const browserErrors = collectBrowserErrors(page)
    const vehicleRef = { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null }
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    await mockJson(page, '/api/vehicle-notices/open', {
      data: [
        { ...campaign, id: 'n-rc', type: 'RECALL', title: 'Synthetic recall', external_ref: 'SYN-RC-77', due_date: '2026-11-15', vehicle: vehicleRef },
        { ...campaign, id: 'n-camp', title: 'Synthetic campaign', due_date: '2027-03-31', due_mileage: 120000, vehicle: vehicleRef },
      ],
      total: 2,
      page: 1,
      limit: 25,
    })
    await page.goto('/vehicles/open-campaigns')

    const due = page.getByTestId('open-campaign-due')
    await expect(due.first()).toContainText('15.11.2026')
    await expect(due.first()).toContainText('Überfällig seit 22 Tagen')
    await expect(due.nth(1)).toContainText('In 114 Tagen')
    await expect(due.nth(1)).toContainText('120')
    await expectNoPageScroll(page)
    expect(browserErrors).toEqual([])
    await attach(page, testInfo, 'open-campaigns-due-overdue-de-375')
  })

  const SEARCHES = [
    ['plate', 'W12345AB'],
    ['plate-dashed', 'w-12345ab'],
    ['vin', 'WVWZZZ1KZ'],
    ['customer', 'Mustermann'],
  ] as const

  test('375px: "Offene Aktionen" finds the case by plate, dashed plate, VIN and customer search', async ({ page }, testInfo) => {
    const errors: string[] = []
    page.on('console', (message) => message.type() === 'error' && !message.text().startsWith('Failed to load resource') && errors.push(message.text()))
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('requestfailed', (request) => request.url().includes('/api/') && errors.push(`${request.method()} ${request.url()}`))
    const seen: string[] = []
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [{ key: 'VOLKSWAGEN', label: 'Volkswagen', count: 27 }] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      seen.push(route.request().url())
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [{ ...campaign, vehicle: { id: vehicle.id, make: 'VW', model: 'Golf', plate: 'W-12345AB', vin: 'WVWZZZ1KZAW000001' } }],
          total: 1,
          page: 1,
          limit: 25,
        }),
      })
    })
    await page.goto('/vehicles/open-campaigns')

    await page.getByRole('combobox', { name: deVehicles.openCampaigns.filters.make }).click()
    await page.getByRole('option', { name: 'Volkswagen (27)' }).click()

    for (const [slug, term] of SEARCHES) {
      await test.step(`search by ${slug} finds the case`, async () => {
        seen.length = 0
        await page.getByLabel(deVehicles.openCampaigns.filters.search).fill(term)
        await expect.poll(() => seen.some((url) => url.includes(`search=${term}`) && url.includes('make=VOLKSWAGEN'))).toBe(true)
        await expect(page.getByText(campaign.title)).toBeVisible()
        await expect(page.getByText('VW Golf')).toBeVisible()
        await expectNoPageScroll(page)
        await attach(page, testInfo, `open-campaigns-search-${slug}-de-375`)
        expect(errors).toEqual([])
      })
    }
  })

  test('375px: the order warns about the open campaign and adds the campaign task', async ({ page }, testInfo) => {
    const order = createMockWorkshopOrder({ id: 'ws-notices', order_number: 'WO-642-0001', vehicle: vehicle as never })
    await mockJson(page, `/api/workshop/orders/${order.id}`, order)
    await mockJson(page, `/api/workshop/orders/${order.id}/estimates`, [])
    let planned = false
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          data: [planned ? { ...campaign, workshop_order_id: order.id } : campaign, warning],
          open_count: 2,
        }),
      }),
    )
    let posted: unknown = null
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/notice-tasks`), (route) => {
      posted = route.request().postDataJSON()
      planned = true
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task-new' }) })
    })
    await page.goto(`/workshop/orders/${order.id}`)

    await openOrderNotices(page)
    const banner = page.getByTestId('vehicle-notice-banner')
    await expect(banner).toBeVisible()
    await expect(banner.getByText(campaign.title)).toBeVisible()
    await expect(banner.getByText(warning.title)).toBeVisible()
    expect(await controlsShorterThan44(banner)).toEqual([])
    await attach(page, testInfo, 'order-campaign-banner-de-375')
    await banner.getByRole('button', { name: deWorkshop.vehicleNotices.addTask }).click()

    await expect.poll(() => posted).toEqual({ notice_id: campaign.id })
    await expect(banner.getByText(deWorkshop.vehicleNotices.taskAdded)).toBeVisible()
    await expect(banner.getByRole('button', { name: deWorkshop.vehicleNotices.addTask })).toHaveCount(0)
    await attach(page, testInfo, 'order-campaign-task-added-de-375')
  })

  test('375px: the check-in vehicle step warns about an open recall before the handover', async ({ page }, testInfo) => {
    const recall = { ...campaign, id: 'notice-recall', type: 'RECALL', title: 'Synthetic brake line recall', external_ref: 'SYN-REC-1' }
    const order = createMockWorkshopOrder({
      id: 'ws-intake-recall',
      order_number: 'WO-642-0002',
      status: 'INTAKE',
      vehicle: vehicle as never,
    })
    const checkIn = {
      id: '64200000-0000-4000-8000-000000000642',
      workshop_order_id: order.id,
      status: 'DRAFT',
      revision: 1,
      condition_json: { schema_version: 1, tyre_season: 'UNKNOWN', exterior_notes: '', interior_notes: '' },
      damage_markers_json: [],
      items_left: '',
      key_count: 0,
      warning_lights: [],
      odometer: 88000,
      fuel_level: 60,
      inspection_id: null,
      content_sha256: null,
      completed_at: null,
      pdf_sha256: null,
      created_at: '2020-01-01T00:00:00.000Z',
      updated_at: '2020-01-01T00:00:00.000Z',
    }
    await mockJson(page, `/api/workshop/orders/${order.id}`, order)
    await mockJson(page, `/api/workshop/orders/${order.id}/check-in`, checkIn)
    await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [recall], open_count: 1 })
    await page.goto(`/workshop/orders/${order.id}/check-in`)

    const banner = page.getByTestId('vehicle-notice-banner')
    await expect(banner).toBeVisible()
    await expect(banner.getByText(recall.title)).toBeVisible()
    await expect(banner.getByText(deEnums.vehicleNoticeType.RECALL)).toBeVisible()
    expect(await controlsShorterThan44(banner)).toEqual([])
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'intake-recall-banner-de-375')
  })

  test('375px: order creation warns about the open campaign before the order is created', async ({ page }, testInfo) => {
    await mockVehicle(page)
    await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [campaign, warning], open_count: 2 })
    await page.goto(`/vehicles/${vehicle.id}`)

    await openVehicleServiceOrder(page)

    const banner = page.getByRole('dialog').getByTestId('vehicle-notice-banner')
    await expect(banner).toBeVisible()
    await expect(banner.getByText(campaign.title)).toBeVisible()
    await expect(banner.getByText(warning.title)).toBeVisible()
    await expect(banner.getByRole('button')).toHaveCount(0)
    await attach(page, testInfo, 'order-creation-banner-de-375')
  })

  test('375px: the mechanic tablet shows the campaign banner without the add button', async ({ page }, testInfo) => {
    const taskId = '8229abb5-16d5-43a0-b5f5-9ce3a5fdc96b'
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'TECH'))
    const task = {
      taskId,
      taskTitle: 'Demo task',
      taskStatus: 'IN_PROGRESS',
      orderId: 'order-1',
      orderNumber: 'WO-642-0003',
      reportedComplaint: null,
      vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', year: 2018, plate: 'W-642QA', vin: 'VIN123' },
      bay: { id: 'bay-1', name: 'Bay 01' },
      sequence: 1,
      scheduledDate: '2020-01-01',
      partLines: [],
      updatedAt: '2020-01-01T10:00:00.000Z',
      hasOpenLaborEntry: true,
      mechanicNotes: '',
      odometer: 80000,
      lineItems: [],
      createdAt: '2020-01-01T10:00:00.000Z',
    }
    await mockJson(page, `/api/mechanic/tasks/${taskId}`, task)
    await mockJson(page, '/api/hr/me/clock', { state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })
    await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [campaign, warning], open_count: 2 })
    await page.goto(`/mechanic/tasks/${taskId}`)

    const banner = page.getByTestId('vehicle-notice-banner')
    await expect(banner).toBeVisible()
    await expect(banner.getByText(campaign.title)).toBeVisible()
    await expect(banner.getByRole('button')).toHaveCount(0)
    await expectNoPageScroll(page)
    await attach(page, testInfo, 'mechanic-tablet-banner-de-375')
  })

  test.describe('AUT-1793: tasks taken over when the service starts', () => {
    const recall = { ...campaign, id: 'notice-recall-77', type: 'RECALL', title: 'Synthetic brake line recall', external_ref: 'UIA-RC-77' }
    const createdOrder = createMockWorkshopOrder({ id: 'ws-1793', order_number: 'WO-1793-0001', vehicle: vehicle as never })

    async function openServiceDialog(page: Page, notices: unknown[]) {
      await stubBackgroundApi(page)
      await mockVehicle(page)
      await mockJson(page, '/api/workshop/search', { data: { vehicles: [], customers: [] } })
      await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: notices, open_count: notices.length })
      await mockJson(page, '/api/workshop/orders/last-odometer', { odometer: null, recordedAt: null, orderNumber: null, source: null })
      await mockJson(page, '/api/workshop/orders/vehicle-open', { orders: [] })
      await mockJson(page, `/api/workshop/orders/${createdOrder.id}`, createdOrder)
      await mockJson(page, `/api/workshop/orders/${createdOrder.id}/estimates`, [])
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(createdOrder) })
      })
      await page.goto(`/vehicles/${vehicle.id}`)
      await openVehicleServiceOrder(page)
      const dialog = page.getByRole('dialog', { name: deWorkshop.orderIntake.title })
      await expect(dialog).toBeVisible()
      await dialog.getByLabel(deWorkshop.orderIntake.odometerPlaceholder).fill('12000')
      await dialog.getByLabel(deWorkshop.orderIntake.fuelPlaceholder).fill('50')
      return dialog
    }

    test('the recall is preselected, the campaign can be ticked, both become tasks of the new order', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posted: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${createdOrder.id}/notice-tasks`), (route) => {
        posted.push((route.request().postDataJSON() as { notice_id: string }).notice_id)
        return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'task-new' }) })
      })
      const dialog = await openServiceDialog(page, [recall, campaign, warning])

      const boxes = dialog.getByRole('checkbox', { name: deWorkshop.vehicleNotices.takeAsTask })
      await expect(boxes).toHaveCount(2)
      await expect(boxes.nth(0)).toBeChecked()
      await expect(boxes.nth(1)).not.toBeChecked()
      // The whole label row is the touch target (the 16 px box inside it is not).
      for (const row of await dialog.locator('label', { hasText: deWorkshop.vehicleNotices.takeAsTask }).all()) {
        expect((await row.boundingBox())?.height).toBeGreaterThanOrEqual(43.5)
      }
      await boxes.nth(1).check()
      await attach(page, testInfo, 'service-dialog-notice-tasks-checked-de-375')
      await dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder }).click()

      await expect.poll(() => posted.sort()).toEqual([campaign.id, recall.id].sort())
      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${createdOrder.id}`))
      await expectOrderPageRendered(page, createdOrder.order_number)

      // Both notices are now planned on the new order: "Offene Aktionen" shows "Geplant: Auftrag …".
      const planned = (notice: typeof campaign) => ({
        ...notice,
        workshop_order_id: createdOrder.id,
        workshop_order_number: createdOrder.order_number,
        vehicle: { id: vehicle.id, make: 'Skoda', model: 'Octavia', plate: 'W-642QA', vin: null },
      })
      await mockJson(page, '/api/vehicle-notices/open', { data: [planned(recall), planned(campaign)], total: 2, page: 1, limit: 25 })
      // Let the order page finish loading its lazy chunks, so leaving it aborts nothing.
      await page.waitForLoadState('networkidle')
      await page.goto('/vehicles/open-campaigns')
      const list = page.getByTestId('open-campaigns-list')
      await expect(list.getByRole('link', { name: `Geplant: Auftrag ${createdOrder.order_number}` })).toHaveCount(2)
      await attach(page, testInfo, 'open-campaigns-planned-after-intake-de-375')
      expect(errors).toEqual([])
    })

    test('a failing task keeps the order and the message names the action', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 500, urlSuffix: '/notice-tasks' })
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${createdOrder.id}/notice-tasks`), (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'down' }) }),
      )
      const dialog = await openServiceDialog(page, [recall])
      await dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder }).click()

      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${createdOrder.id}`))
      await expectOrderPageRendered(page, createdOrder.order_number)
      const message = deWorkshop.vehicleNotices.intakeTaskFailed.replace('{{actions}}', '')
      await expect(page.getByText(message.split(':')[0], { exact: false }).first()).toBeVisible()
      // The action itself stands behind the notice line of the order.
      await openOrderNotices(page)
      await expect(page.getByText(recall.external_ref, { exact: false }).first()).toBeVisible()
      await expectOrderPageRendered(page, createdOrder.order_number)
      await attach(page, testInfo, 'service-dialog-notice-task-failed-de-375')
      expect(errors).toEqual([])
    })

    test('without campaigns or recalls the dialog offers no task checkbox (empty state)', async ({ page }) => {
      const dialog = await openServiceDialog(page, [warning])

      await expect(dialog.getByTestId('vehicle-notice-banner')).toBeVisible()
      await expect(dialog.getByRole('checkbox', { name: deWorkshop.vehicleNotices.takeAsTask })).toHaveCount(0)
    })

    test('the order intake dialog offers the tasks on the existing-vehicle tab only and creates them', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const posted: string[] = []
      await stubBackgroundApi(page)
      await mockJson(page, '/api/workshop/orders/last-odometer', { odometer: null, recordedAt: null, orderNumber: null, source: null })
      await mockJson(page, '/api/workshop/orders/vehicle-open', { orders: [] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/search'), (route) =>
        route.fulfill({
          json: { data: { vehicles: [{ id: vehicle.id, year: 2020, make: 'Skoda', model: 'Octavia', vin: null, plate: 'W-642QA', customer: { id: 'cus-1', first_name: 'Jane', last_name: 'Smith', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' } }], customers: [] } },
        }),
      )
      await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [recall, campaign], open_count: 2 })
      await mockJson(page, '/api/workshop/orders', createMockListResponse([]))
      await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
        if (route.request().method() !== 'POST') return route.fallback()
        return route.fulfill({ status: 201, json: createdOrder })
      })
      await mockJson(page, `/api/workshop/orders/${createdOrder.id}`, createdOrder)
      await mockJson(page, `/api/workshop/orders/${createdOrder.id}/estimates`, [])
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${createdOrder.id}/notice-tasks`), (route) => {
        posted.push((route.request().postDataJSON() as { notice_id: string }).notice_id)
        return route.fulfill({ status: 201, json: { id: 'task-new' } })
      })
      await page.goto('/workshop/orders')
      await page.getByRole('button', { name: deWorkshop.orders.list.newOrder, exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByPlaceholder(deWorkshop.orderIntake.searchPlaceholder).fill('Skoda')
      await dialog.getByRole('button', { name: /Skoda Octavia/ }).click()
      await dialog.getByLabel(deWorkshop.orderIntake.odometerPlaceholder).fill('12000')
      await dialog.getByLabel(deWorkshop.orderIntake.fuelPlaceholder).fill('50')

      const boxes = dialog.getByRole('checkbox', { name: deWorkshop.vehicleNotices.takeAsTask })
      await expect(boxes).toHaveCount(2)
      await expect(boxes.nth(0)).toBeChecked()
      await expect(boxes.nth(1)).not.toBeChecked()
      await dialog.getByTestId('vehicle-notice-banner').scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'order-intake-dialog-notice-tasks-de-375')

      await dialog.getByRole('tab', { name: deWorkshop.orderIntake.tabNewVehicle }).click()
      await expect(dialog.getByTestId('vehicle-notice-banner')).toBeVisible()
      await expect(dialog.getByRole('checkbox', { name: deWorkshop.vehicleNotices.takeAsTask })).toHaveCount(0)
      await dialog.getByTestId('vehicle-notice-banner').scrollIntoViewIfNeeded()
      await attach(page, testInfo, 'order-intake-dialog-new-vehicle-tab-no-tasks-de-375')

      await dialog.getByRole('tab', { name: deWorkshop.orderIntake.tabExisting }).click()
      await dialog.getByRole('button', { name: deWorkshop.orderIntake.createOrder }).click()
      await expect.poll(() => posted).toEqual([recall.id])
      // The order list creates in place: the dialog closes and the list stays.
      await expect(dialog).toBeHidden()
      await expect(page.getByText(deWorkshop.orderIntake.toastOrderCreated).first()).toBeVisible()
      expect(errors).toEqual([])
    })
  })
})

/** AUT-1795: dismissing or closing a campaign without an order needs a reason. */
test.describe('Vehicle notice resolution reason (AUT-1795)', () => {
  test.use({ viewport: { width: 375, height: 844 } })
  const dialogText = deVehicles.notices.resolveDialog

  async function openNotices(page: Page, resolved: unknown = null, status = 200, error?: unknown) {
    await mockVehicle(page)
    await mockScopeContextHandshake(page)
    await mockJson(page, '/api/me/sites', [])
    await mockJson(page, '/api/saved-views', { data: [] })
    await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicle.id}`, [])
    await mockJson(page, `/api/tyre-sets/by-customer/${vehicle.customer.id}`, [])
    let done = false
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices`), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: done && resolved ? [resolved] : [campaign], open_count: done ? 0 : 1 }),
      }),
    )
    const posts: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices/${campaign.id}/resolve`), (route) => {
      posts.push(route.request().postDataJSON())
      if (status !== 200) {
        return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(error) })
      }
      done = true
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(resolved) })
    })
    await page.goto(`/vehicles/${vehicle.id}`)
    return posts
  }

  async function pickReason(page: Page, label: string) {
    await page.getByRole('dialog').getByRole('combobox', { name: dialogText.reason }).click()
    await page.getByRole('option', { name: label }).click()
  }

  test('375px: dismissing needs a reason, saves it with the note and shows both afterwards', async ({ page }, testInfo) => {
    const reason = deEnums.vehicleNoticeResolutionReason.NOT_AFFECTED
    const closed = {
      ...campaign,
      status: 'DISMISSED',
      resolved_at: '2026-01-02T10:00:00.000Z',
      resolution_reason: 'NOT_AFFECTED',
      resolution_note: 'Hersteller bestätigt',
    }
    const problems = watchForErrors(page)
    const posts = await openNotices(page, closed)

    await page.getByRole('button', { name: deVehicles.notices.dismiss }).click()
    const dialog = page.getByRole('dialog', { name: dialogText.dismissTitle })
    const confirm = dialog.getByRole('button', { name: dialogText.dismissConfirm })
    await expect(confirm).toBeDisabled()
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await attach(page, testInfo, 'notice-dismiss-reason-required-de-375')

    await pickReason(page, reason)
    await dialog.getByLabel(dialogText.note).fill('Hersteller bestätigt')
    await confirm.click()

    await expect.poll(() => posts).toEqual([{ status: 'DISMISSED', resolution_reason: 'NOT_AFFECTED', resolution_note: 'Hersteller bestätigt' }])
    await expect(page.getByText(reason)).toBeVisible()
    await expect(page.getByText('Hersteller bestätigt')).toBeVisible()
    expect(problems).toEqual([])
    await attach(page, testInfo, 'notice-dismissed-reason-shown-de-375')
  })

  test('375px: a server rejection for a missing reason shows the error text', async ({ page }, testInfo) => {
    const code = 'VEHICLE_NOTICE_RESOLUTION_REASON_REQUIRED'
    await openNotices(page, null, 422, { statusCode: 422, code, message: 'reason' })

    await page.getByRole('button', { name: deVehicles.notices.dismiss }).click()
    await pickReason(page, deEnums.vehicleNoticeResolutionReason.OTHER)
    await page.getByRole('dialog').getByRole('button', { name: dialogText.dismissConfirm }).click()

    await expect(page.getByText(deErrors.codes.VEHICLE_NOTICE_RESOLUTION_REASON_REQUIRED)).toBeVisible()
    await attach(page, testInfo, 'notice-dismiss-reason-error-de-375')
  })
})

test.describe('Offene Aktionen: contact and appointment (AUT-3661)', () => {
  // Tall enough that the fixed phone tab bar does not cover the rows in the screenshots.
  test.use({ viewport: { width: 375, height: 1400 } })

  const contact = { id: 'cust-rc', name: 'Erika Muster', phone: '+43 660 1234567', email: 'erika@example.test' }
  const vehicleOf = (id: string, plate: string, inventory_role: string, customer_id: string | null) => ({
    id,
    make: 'Skoda',
    model: 'Octavia',
    plate,
    vin: null,
    inventory_role,
    customer_id,
  })
  const recall = {
    ...campaign,
    id: 'notice-recall',
    type: 'RECALL',
    title: 'Synthetic brake recall',
    external_ref: 'SYN-RC-1',
    open_order: null,
    vehicle: vehicleOf('veh-rc', 'W-3661A', 'CUSTOMER', contact.id),
    customer: { ...contact, phone_consent_allowed: true },
  }

  async function mockList(page: Page, rows: () => unknown[]) {
    await mockJson(page, '/api/vehicle-notices/open/makes', { data: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-notices/open'), (route) => {
      const data = rows()
      return route.fulfill({ json: { data, total: data.length, page: 1, limit: 25, actions: [], actions_total: 0 } })
    })
  }

  test('375px: the row shows customer, phone and e-mail; only the campaign without consent says no call', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await stubBackgroundApi(page)
    await mockPageChrome(page)
    await mockList(page, () => [
      recall,
      { ...recall, id: 'notice-camp', type: 'CAMPAIGN', customer: { ...contact, phone_consent_allowed: false } },
    ])
    await page.goto('/vehicles/open-campaigns')

    const rows = page.getByTestId('open-campaign-contact')
    await expect(rows.first().getByRole('link', { name: contact.name })).toHaveAttribute('href', `/customers/${contact.id}`)
    await expect(rows.first().getByRole('link', { name: contact.phone })).toHaveAttribute('href', `tel:${contact.phone}`)
    await expect(rows.first().getByRole('link', { name: contact.email })).toHaveAttribute('href', `mailto:${contact.email}`)
    await expect(rows.first().getByTestId('customer-no-call-badge')).toHaveCount(0)
    await expect(rows.nth(1).getByTestId('customer-no-call-badge')).toBeVisible()
    await expect(rows.nth(1).getByRole('link', { name: contact.phone })).toHaveCount(0)
    expect(await controlsShorterThan44(page.getByTestId('open-campaigns-list'))).toEqual([])
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'open-campaigns-contact-de-375')
  })

  test('375px: stock and customer-less vehicles stay recognisable and offer no appointment', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await stubBackgroundApi(page)
    await mockPageChrome(page)
    await mockList(page, () => [
      { ...recall, id: 'n-stock', vehicle: vehicleOf('v-stock', 'W-1ST', 'USED', null), customer: null },
      { ...recall, id: 'n-orphan', vehicle: vehicleOf('v-orphan', 'W-2OR', 'CUSTOMER', null), customer: null },
    ])
    await page.goto('/vehicles/open-campaigns')

    await expect(page.getByTestId('open-campaign-ownership')).toHaveText([
      deVehicles.openCampaigns.ownership.USED,
      deVehicles.openCampaigns.ownership.noCustomer,
    ])
    await expect(page.getByTestId('open-campaign-contact')).toHaveCount(0)
    await expect(page.getByRole('link', { name: deVehicles.dueRowActions.plan })).toHaveCount(0)
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'open-campaigns-no-customer-de-375')
  })

  /** Planner with one bay, the vehicle of the recall and the order the sheet creates. */
  async function mockPlanner(page: Page) {
    await page.clock.setFixedTime(new Date('2026-08-17T04:00:00.000Z'))
    const openings = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, isClosed: false, openTime: '07:30', closeTime: '17:00' }))
    await mockJson(page, '/api/workshop/settings', {
      timezone: 'Europe/Vienna',
      slotMinutes: 60,
      holidayCountryIso: 'AT',
      holidaySubdivisionCode: null,
      openingHours: openings,
    })
    await mockJson(page, '/api/workshop/planner', {
      timezone: 'Europe/Vienna',
      slotMinutes: 60,
      range: { from: '2026-08-17T05:30:00.000Z', to: '2026-08-18T05:30:00.000Z' },
      bays: [{ id: 'bay-1', name: 'Bühne 1', isActive: true, sortOrder: 1 }],
      openings,
      holidays: [],
      employeesAway: [],
      bookings: [],
    })
    await mockJson(page, '/api/vehicles/veh-rc', {
      id: 'veh-rc',
      make: 'Skoda',
      model: 'Octavia',
      year: 2020,
      plate: 'W-3661A',
      customer: { id: contact.id, first_name: 'Erika', last_name: 'Muster' },
    })
    const order = createMockWorkshopOrder({ id: 'order-rc', order_number: 'WO-2026-3661', status: 'SCHEDULED' })
    await mockJson(page, `/api/workshop/orders/${order.id}`, order)
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.request().method() === 'POST' ? route.fulfill({ status: 201, json: order }) : route.fallback(),
    )
    return order
  }

  async function bookFromList(page: Page) {
    await page.goto('/vehicles/open-campaigns')
    await page.getByRole('link', { name: deVehicles.dueRowActions.plan }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByTestId('planner-selected-vehicle')).toContainText('W-3661A')
    await expect(sheet.locator('#planner-issue')).toHaveValue('SYN-RC-1 Synthetic brake recall')
    await sheet.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Bühne 1' }).click()
    for (const [side, time] of [['start', '09:00'], ['end', '10:00']] as const) {
      await sheet.locator(`#planner-${side}`).fill('18.08.2026')
      await sheet.locator(`#planner-${side}-time`).fill(time)
    }
    return sheet
  }

  test('375px: "Termin planen" is prefilled and saving marks the case as planned', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await stubBackgroundApi(page)
    await mockPageChrome(page)
    const order = await mockPlanner(page)
    let posted: unknown
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/notice-tasks`), (route) => {
      posted = route.request().postDataJSON()
      return route.fulfill({ status: 201, json: { id: 'task-1' } })
    })
    await mockList(page, () => [
      posted ? { ...recall, workshop_order_id: order.id, workshop_order_number: order.order_number } : recall,
    ])

    const sheet = await bookFromList(page)
    await attach(page, testInfo, 'open-campaigns-plan-prefill-de-375')
    await sheet.getByRole('button', { name: deWorkshop.planner.createSheet.createButton }).click()

    await expect.poll(() => posted).toEqual({ notice_id: recall.id })
    await expectOrderPageRendered(page, order.order_number)
    expect(errors).toEqual([])
    await page.goto('/vehicles/open-campaigns')
    await expect(page.getByRole('link', { name: `Geplant: Auftrag ${order.order_number}` })).toBeVisible()
    await expect(page.getByRole('link', { name: deVehicles.dueRowActions.plan })).toHaveCount(0)
    await attach(page, testInfo, 'open-campaigns-planned-de-375')
  })

  test('375px: a failed task keeps the appointment and shows the error', async ({ page }, testInfo) => {
    await stubBackgroundApi(page)
    await mockPageChrome(page)
    const order = await mockPlanner(page)
    const errors = trackErrors(page, { status: 409, urlSuffix: `/api/workshop/orders/${order.id}/notice-tasks` })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/notice-tasks`), (route) =>
      route.fulfill({ status: 409, json: { code: 'WORKSHOP_NOTICE_TASK_ALREADY_PLANNED', message: 'already planned' } }),
    )
    await mockList(page, () => [recall])

    const sheet = await bookFromList(page)
    await sheet.getByRole('button', { name: deWorkshop.planner.createSheet.createButton }).click()

    await expect(page.getByText(deErrors.codes.WORKSHOP_NOTICE_TASK_ALREADY_PLANNED)).toBeVisible()
    await expect(page).toHaveURL(new RegExp(`/workshop/orders/${order.id}`))
    expect(errors).toEqual([])
    await attach(page, testInfo, 'open-campaigns-plan-task-failed-de-375')
  })
})

test.describe('Manual recall on the vehicle (AUT-3665)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  const recall = {
    ...campaign,
    id: 'notice-recall',
    type: 'RECALL',
    title: 'Synthetic brake hose recall',
    external_ref: 'SYN-RC-9',
    source: 'MANUAL',
  }
  const duplicateCode = 'VEHICLE_NOTICE_CAMPAIGN_DUPLICATE'

  /** The vehicle with no notices yet; a successful POST makes the recall appear in the next GET. */
  async function openRecallDialog(page: Page, status: number) {
    const posts: unknown[] = []
    await stubBackgroundApi(page)
    await mockVehicle(page)
    await mockPageChrome(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/notices`), (route) => {
      const saved = status === 201 && posts.length > 0
      return route.fulfill({ json: { data: saved ? [recall] : [], open_count: saved ? 1 : 0 } })
    })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/campaigns`), (route) => {
      posts.push(route.request().postDataJSON())
      return route.fulfill({
        status,
        json: status === 201 ? recall : { statusCode: status, code: duplicateCode, message: 'duplicate' },
      })
    })
    await page.goto(`/vehicles/${vehicle.id}`)
    await page.getByRole('button', { name: deVehicles.campaign.add }).click()
    return { posts, dialog: page.getByRole('dialog') }
  }

  async function fill(page: Page) {
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(deVehicles.campaign.code, { exact: true }).fill(recall.external_ref)
    await dialog.getByLabel(deVehicles.campaign.title, { exact: true }).fill(recall.title)
  }

  test('375px: an empty form says why it cannot be saved', async ({ page }, testInfo) => {
    const { dialog } = await openRecallDialog(page, 201)
    await expect(dialog.getByRole('button', { name: deVehicles.notices.dialog.save })).toBeDisabled()
    await expect(dialog.getByText(deVehicles.campaign.missing)).toBeVisible()
    expect(await controlsShorterThan44(dialog)).toEqual([])
    await expectNoPageScroll(page)
    await testInfo.attach('campaign-dialog-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('375px: saving a recall shows it on the vehicle without errors', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const { posts, dialog } = await openRecallDialog(page, 201)
    await fill(page)
    await dialog.getByRole('button', { name: deVehicles.notices.dialog.save }).click()

    await expect(dialog).toHaveCount(0)
    await expect(page.getByText(recall.title)).toBeVisible()
    await expect(page.getByText(recall.external_ref)).toBeVisible()
    expect(posts).toEqual([{ type: 'RECALL', external_ref: recall.external_ref, title: recall.title, due_date: null }])
    expect(errors).toEqual([])
    await page.getByText(recall.title).scrollIntoViewIfNeeded()
    await testInfo.attach('campaign-created-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('375px: an impossible due date stays in the field and blocks saving', async ({ page }, testInfo) => {
    const { posts, dialog } = await openRecallDialog(page, 201)
    await fill(page)
    const due = dialog.getByLabel(deVehicles.campaign.due, { exact: true })
    await due.fill('31.02.2027')
    await due.blur()

    await expect(due).toHaveValue('31.02.2027')
    await expect(dialog.getByRole('button', { name: deVehicles.notices.dialog.save })).toBeDisabled()
    await expect(dialog.getByText(deVehicles.campaign.dueInvalid)).toBeVisible()
    expect(posts).toEqual([])
    await testInfo.attach('campaign-due-invalid-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    // Corrected date and the other type: both arrive as chosen.
    await due.fill('31.03.2027')
    await dialog.getByRole('combobox', { name: deVehicles.campaign.type }).click()
    await page.getByRole('option', { name: deEnums.vehicleNoticeType.CAMPAIGN }).click()
    await dialog.getByRole('button', { name: deVehicles.notices.dialog.save }).click()
    await expect.poll(() => posts).toEqual([
      { type: 'CAMPAIGN', external_ref: recall.external_ref, title: recall.title, due_date: '2027-03-31' },
    ])
  })

  test('375px: a code already on the vehicle is refused with its reason', async ({ page }, testInfo) => {
    const { dialog } = await openRecallDialog(page, 409)
    await fill(page)
    await dialog.getByRole('button', { name: deVehicles.notices.dialog.save }).click()

    await expect(dialog.getByRole('alert')).toHaveText(deErrors.codes.VEHICLE_NOTICE_CAMPAIGN_DUPLICATE)
    await testInfo.attach('campaign-duplicate-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
