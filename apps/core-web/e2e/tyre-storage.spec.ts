import { test, expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'
import {
  createMockListResponse,
  createMockCustomerDetailResponse,
  createMockWorkshopOrder,
} from './utils/mock-factories'
import { DE_INVENTORY } from './helpers/de-inventory'
import { DE_STATUS } from './helpers/de-enums'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'
import { measurement } from '../src/features/tyre-report/tyre-report.test-fixtures'
import type { TyreSet } from '../src/api/tyre-storage'
import { UI_LANGUAGE_STORAGE_KEY } from '../src/lib/i18n/constants'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import enEnums from '../../../locales/en/enums.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }

const mockTyreSet = {
  id: 'tyre-set-1',
  number: 'TS-000042',
  customerId: 'cust-1',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  locationId: 'loc-1',
  locationCode: 'RACK-A',
  label: 'Winter 18"',
  season: 'WINTER',
  tyreCount: 4,
  rimType: 'ALLOY',
  brand: null,
  model: null,
  dimension: '225/45 R18',
  dotCodes: [],
  treadDepthMm: null,
  conditionNotes: null,
  status: 'IN_STORAGE',
  storedSince: '2026-01-01',
  plannedSwapOn: '2026-03-01',
  binLabel: 'R3-F2-07',
  customerName: 'Demo Kunde',
  vehiclePlate: 'W-TEST-1',
  customerPhone: '+43123456789',
  customerEmail: 'pilot@example.com',
  events: [],
}

const qaPrintTyreSet = {
  ...mockTyreSet,
  label: '18" · W-1130QA',
  customerName: 'Max Muster',
  vehiclePlate: 'W-1130QA',
  locationCode: 'QA1130R-R01',
  binLabel: 'QA1130R-R01-A3',
  storedSince: '2026-04-15',
}

async function openTyreSetForPrint(
  page: Page,
  tyreSet: typeof mockTyreSet & Pick<TyreSet, 'latestMeasurement'>,
) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ json: [] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/${tyreSet.id}`), (route) =>
    route.fulfill({ json: tyreSet }),
  )
  await new AutoCorePage(page, 'Reifenlager').navigate(`/workshop/tyre-storage/${tyreSet.id}`)
  await expect(page.getByRole('heading', { name: tyreSet.label, exact: true })).toBeVisible()
  return page.locator('.tyre-set-print-tag')
}

async function attachPrintLabel(page: Page, testInfo: TestInfo, tag: Locator, name: string) {
  for (const viewport of [{ width: 1280, height: 720 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(viewport)
    await expect(tag).toBeInViewport()
    const labelShot = `${name}-${viewport.width}`
    await testInfo.attach(`${labelShot}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  }
}

/** Same set after an Auslagerung: status ON_VEHICLE with the latest CHECK_OUT on 2026-04-15. */
const mockCheckedOutTyreSet = {
  ...mockTyreSet,
  status: 'ON_VEHICLE',
  events: [
    { id: 'event-1', eventType: 'CHECK_IN', occurredAt: '2026-01-01T09:00:00Z' },
    { id: 'event-2', eventType: 'CHECK_OUT', occurredAt: '2026-04-15T10:00:00Z' },
  ],
}

/** Second list row so the Am Fahrzeug status filter visibly narrows the result. */
const mockOnVehicleListTyreSet = {
  ...mockTyreSet,
  id: 'tyre-set-2',
  label: 'Ganzjahres 18',
  season: 'ALL_SEASON',
  status: 'ON_VEHICLE',
  vehiclePlate: 'W-ON-2',
}

const EINLAGERN = DE_INVENTORY.tyreStorage.einlagern
const TREAD_LABEL = deWorkshop.tyreReport.positions
const TREAD_FIELD = 'Geringste Profiltiefe (mm)'

/** Types one lowest tread value into every wheel of the measurement form. */
async function fillEinlagernTreads(page: Page, value = '4,5') {
  for (const position of ['FL', 'FR', 'RL', 'RR'] as const) {
    await page.getByLabel(`${TREAD_LABEL[position]} ${TREAD_FIELD}`).fill(value)
  }
}

/** The stepper button; on phones it switches the visible step, from md it scrolls to the section. */
function einlagernStep(page: Page, step: 'set' | 'measurement' | 'storage'): Locator {
  return page.getByRole('navigation', { name: EINLAGERN.stepsAria }).getByRole('button', { name: EINLAGERN.steps[step] })
}

/** Document-relative vertical position, independent of the current scroll offset. */
async function documentTop(locator: Locator): Promise<number> {
  return locator.evaluate((element) => element.getBoundingClientRect().top + window.scrollY)
}

/** Filter control after an unlinked label in the tyre list filter row. */
function filterControlAfterLabel(page: Page, label: string): Locator {
  return page.locator(`label:text-is("${label}")`).locator('xpath=following-sibling::*[1]')
}

/** Status select trigger in the filter row; the Label element is not linked, so target its sibling. */
function statusFilterTrigger(page: Page): Locator {
  return filterControlAfterLabel(page, DE_INVENTORY.tyreStorage.list.filters.status)
}

/** True when the empty input's placeholder fits inside its padding box. */
async function placeholderFits(input: Locator): Promise<boolean> {
  return input.evaluate((el) => {
    const field = el as HTMLInputElement
    const style = getComputedStyle(field)
    const probe = document.createElement('span')
    probe.textContent = field.placeholder
    probe.style.font = style.font
    probe.style.letterSpacing = style.letterSpacing
    probe.style.position = 'absolute'
    probe.style.visibility = 'hidden'
    probe.style.whiteSpace = 'nowrap'
    document.body.appendChild(probe)
    const textWidth = probe.getBoundingClientRect().width
    probe.remove()
    const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
    return textWidth <= field.clientWidth - padding + 0.5
  })
}

async function mockTyreSetListRoutes(
  page: Page,
  options: { statusFilteredToOnVehicle?: boolean } = {},
) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([]),
    })
  })
  const rowsFor = (url: URL) =>
    options.statusFilteredToOnVehicle && url.searchParams.get('status') !== null
      ? [mockOnVehicleListTyreSet]
      : [mockTyreSet, mockOnVehicleListTyreSet]
  await mockScopeContextHandshake(page)
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/capped-count'), async (route) => {
    const rows = rowsFor(new URL(route.request().url()))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: rows.length, isCapped: false, scopeContextDigest: e2eActiveScopeContextDigest(page) }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), async (route) => {
    if (route.request().method() !== 'GET') {
      await route.continue()
      return
    }
    const rows = rowsFor(new URL(route.request().url()))
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: rows,
        meta: { nextCursor: null, hasNextPage: false, limit: 50, scopeContextDigest: e2eActiveScopeContextDigest(page) },
      }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: [] }),
    })
  })
}

const chipSets = [
  { ...mockTyreSet, id: 'tyre-set-1', locationCode: 'QA1130R-R01', binLabel: 'QA1130R-R01-A3', plannedSwapOn: '2026-12-01' },
  { ...mockTyreSet, id: 'tyre-set-2', label: 'Sommer 17"', season: 'SUMMER', status: 'ON_VEHICLE', plannedSwapOn: null, binLabel: null },
]

/** Minimal vehicle-detail mocks so the vehicle page renders the two tyre chips. */
async function mockVehiclePageWithTyreChips(page: import('@playwright/test').Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'veh-1',
        vin: 'WAUZZZ8V1GA000001',
        make: 'Audi',
        model: 'A3',
        year: 2018,
        license_plate: 'W-12345X',
        status: 'ACTIVE',
        customer: { id: 'cust-1', type: 'PRIVATE', first_name: 'Max', last_name: 'Muster' },
        pickerl_due: { due_date: '2027-03-31', due_month: '2027-03', status: 'OK', warnings: [] },
        sales: [],
        sales_orders: [],
        workshop_orders: [],
        invoices: [],
      }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/parties'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], suggested_bill_to: null }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/inspection-records'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-1/pickerl-open-order'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(null) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: chipSets }) }),
  )
}

/** Interpolates a German tyreStorage.detail field template ("Lagerplatz: {{value}}"). */
function detailField(key: 'bin' | 'location' | 'plannedSwap', value: string) {
  return DE_INVENTORY.tyreStorage.detail[key].replace('{{value}}', value)
}

/** The hidden print tag repeats storage rows for paper; on-screen assertions stay inside the visible storage card. */
function storageCard(page: Page): Locator {
  return page
    .locator('.tyre-set-detail .no-print')
    .filter({ hasText: DE_INVENTORY.tyreStorage.detail.storageTitle })
}

/** Waits out the 200 ms framer-motion route fade so screenshots capture the final state, not a transition. */
async function waitForRouteFade(page: import('@playwright/test').Page) {
  await expect(async () => {
    const opacity = await page.evaluate(() => {
      const heading = document.querySelector('h1')
      if (!heading) return 0
      let effective = 1
      for (let node: Element | null = heading; node; node = node.parentElement) {
        effective *= Number(getComputedStyle(node).opacity)
      }
      return effective
    })
    expect(opacity).toBeGreaterThan(0.99)
  }).toPass({ timeout: 5_000 })
}

test.describe('Reifenlager', () => {
  test('shows tyre storage list', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [mockTyreSet] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [] }),
      })
    })

    await corePage.navigate('/workshop/tyre-storage')
    await expect(page.getByText('Winter 18"')).toBeVisible()
  })

  test('due view shows phone and email columns', async ({ page }) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [mockTyreSet] }),
      })
    })

    await corePage.navigate('/workshop/tyre-storage')
    await page.getByRole('button', { name: new RegExp(DE_INVENTORY.actions.dueForSwap) }).click()
    await expect(page.getByText('+43123456789')).toBeVisible()
    await expect(page.getByText('pilot@example.com')).toBeVisible()
  })

  test('due view groups by appointment with urgency, plate and Regal (AUT-1123)', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, 'Reifenlager')
    const due = DE_INVENTORY.tyreStorage.list.due
    const booked = (id: string, plate: string, orderNumber: string, startsAt: string, worstStatus: string) => ({
      ...mockTyreSet,
      id,
      label: `Winterräder ${plate}`,
      vehiclePlate: plate,
      plannedSwapOn: '2026-12-05',
      nextWorkshopOrder: { id: `order-${id}`, orderNumber, scheduledStartAt: startsAt },
      latestMeasurement: { worstStatus },
    })
    const rows = [
      booked('set-w', 'W-1130QA', 'WO-2026-0074', '2026-12-01T08:00:00.000Z', 'GOOD'),
      booked('set-t', 'T-1130QA', 'WO-2026-0075', '2026-12-02T08:00:00.000Z', 'URGENT'),
      { ...mockTyreSet, id: 'set-u', label: 'Winterräder U-1', vehiclePlate: 'U-1', nextWorkshopOrder: null },
    ]
    await page.clock.setFixedTime(new Date('2026-11-30T09:00:00.000Z'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ json: [] }),
    )
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ json: { data: rows } }),
    )

    for (const [width, height] of [[1280, 900], [375, 812]] as const) {
      await page.setViewportSize({ width, height })
      await corePage.navigate('/workshop/tyre-storage?action=tyreSet.showDue')
      const tomorrow = page.getByRole('region', { name: new RegExp(due.groups.tomorrow) })
      const dayAfter = page.getByRole('region', { name: new RegExp(due.groups.dayAfter) })
      const unbooked = page.getByRole('region', { name: new RegExp(due.groups.unbooked) })
      await expect(tomorrow.getByRole('link', { name: 'WO-2026-0074' })).toBeVisible()
      await expect(dayAfter.getByRole('link', { name: 'WO-2026-0075' })).toBeVisible()
      await expect(dayAfter.getByText(due.urgency.URGENT)).toBeVisible()
      await expect(unbooked.getByRole('link', { name: 'U-1', exact: true })).toBeVisible()
      await expect(tomorrow.getByText('RACK-A · R3-F2-07')).toBeVisible()
      const phone = tomorrow.getByRole('link', { name: '+43123456789' })
      await expect(phone).toHaveAttribute('href', 'tel:+43123456789')
      expect((await phone.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`tyre-due-grouped-de-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    }
  })

  test('check-in requires a rack and shows the stored result on 409 TYRE_SET_STATE_CHANGED instead of an error (AUT-1130)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    let checkedIn = false
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(checkedIn ? mockTyreSet : { ...mockTyreSet, status: 'RETURNED', locationId: null }),
        })
        return
      }
      await route.continue()
    })
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/inventory/locations'),
      async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            { id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' },
            { id: 'loc-2', code: 'RACK-B', name: 'Rack B', type: 'customer_storage' },
          ]),
        })
      },
    )
    await page.route(
      AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-in'),
      async (route) => {
        checkedIn = true
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ code: 'TYRE_SET_STATE_CHANGED', message: 'TYRE_SET_STATE_CHANGED: refresh' }),
        })
      },
    )

    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByRole('heading', { name: "Winter 18\"" })).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
    const dialog = page.getByRole('dialog', { name: EINLAGERN.titleExisting })
    await expect(einlagernStep(page, 'measurement')).toHaveAttribute('aria-current', 'step')
    await fillEinlagernTreads(page)
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(einlagernStep(page, 'storage')).toHaveAttribute('aria-current', 'step')
    await expect(dialog.getByText(EINLAGERN.required)).toBeVisible()
    await page.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await page.getByRole('option', { name: /RACK-A/ }).click()
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText(DE_STATUS.IN_STORAGE).first()).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await testInfo.attach('aut-1130-re-einlagern-state-changed-stored-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('puts the Lagerung card above the wheels on phones and below the report on desktop', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...mockTyreSet, latestMeasurement: measurement }),
      })
    })

    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await waitForDeNamespace(page, 'workshop')
    const storageTitle = page.getByRole('heading', {
      name: DE_INVENTORY.tyreStorage.detail.storageTitle,
    })
    const firstWheel = page.getByRole('article', { name: 'Vorne links' })
    const binRow = storageCard(page).getByText(`Lagerplatz: ${mockTyreSet.binLabel}`)
    await expect(storageTitle).toBeVisible({ timeout: 20_000 })
    await expect(firstWheel).toBeVisible({ timeout: 20_000 })

    await page.setViewportSize({ width: 1280, height: 900 })
    expect(await documentTop(storageTitle)).toBeGreaterThan(await documentTop(firstWheel))
    await storageTitle.scrollIntoViewIfNeeded()
    await expect(binRow).toBeInViewport({ ratio: 1 })
    await testInfo.attach('tyre-set-detail-storage-order-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    expect(await documentTop(storageTitle)).toBeLessThan(await documentTop(firstWheel))
    await storageTitle.scrollIntoViewIfNeeded()
    await expect(binRow).toBeInViewport({ ratio: 1 })
    await testInfo.attach('tyre-set-detail-storage-order-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('Auslagern with a thousands separator in the odometer sends the integer (AUT-2090)', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, 'Reifenlager')
    const bodies: unknown[] = []
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('response', (response) => { if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`) })
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/bays']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ json: createMockListResponse([]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() !== 'GET') { await route.continue(); return }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockTyreSet) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-out'), async (route) => {
      bodies.push(route.request().postDataJSON())
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockTyreSet) })
    })
    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkOut }).click()
    const odometer = page.getByLabel(DE_INVENTORY.tyreStorage.actionDialog.odometer)
    const confirm = page.getByRole('dialog').getByRole('button', { name: DE_INVENTORY.actions.confirm })
    await odometer.fill('45,3')
    await expect(odometer).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByText(DE_INVENTORY.tyreStorage.actionDialog.odometerInvalid)).toBeVisible()
    await expect(confirm).toBeDisabled()
    await testInfo.attach('aut-2090-odometer-invalid-de', { body: await page.screenshot(), contentType: 'image/png' })
    await odometer.fill('45,300')
    await odometer.blur()
    await expect(odometer).toHaveValue('45.300')
    await testInfo.attach('aut-2090-odometer-formatted-de', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ odometer: 45300 })
    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test('replaces the storage rows with the checkout date after Auslagern', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([]),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...mockCheckedOutTyreSet, latestMeasurement: measurement }),
      })
    })

    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await waitForDeNamespace(page, 'workshop')
    const heading = page.getByRole('heading', { name: mockTyreSet.label })
    await expect(heading).toBeVisible({ timeout: 20_000 })
    const checkedOutRow = page.getByText(
      DE_INVENTORY.tyreStorage.detail.checkedOutAt.replace('{{value}}', '15.04.2026'),
    )
    await expect(checkedOutRow).toBeVisible({ timeout: 20_000 })
    await expect(
      page.getByText(DE_INVENTORY.tyreStorage.detail.bin.replace('{{value}}', mockTyreSet.binLabel)),
    ).toHaveCount(0)
    await expect(
      page.getByText(
        DE_INVENTORY.tyreStorage.detail.location.replace('{{value}}', mockTyreSet.locationCode),
      ),
    ).toHaveCount(0)
    await expect(
      page.getByText(DE_INVENTORY.tyreStorage.detail.storedSince.replace('{{value}}', '01.01.2026')),
    ).toHaveCount(0)
    await checkedOutRow.scrollIntoViewIfNeeded()
    await expect(checkedOutRow).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-1115-on-vehicle-checked-out-detail-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('status filter Am Fahrzeug keeps only the on-vehicle set in the list', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await mockTyreSetListRoutes(page, { statusFilteredToOnVehicle: true })

    await corePage.navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    const inStorageRow = page.getByText(mockTyreSet.label)
    const onVehicleRow = page.getByText(mockOnVehicleListTyreSet.label)
    await expect(inStorageRow).toBeVisible({ timeout: 20_000 })
    await expect(onVehicleRow).toBeVisible()

    const trigger = statusFilterTrigger(page)
    await trigger.click()
    const onVehicleOption = page.getByRole('option', {
      name: DE_INVENTORY.tyreStorage.list.filters.onVehicle,
    })
    await onVehicleOption.click()

    await expect(trigger).toContainText(DE_INVENTORY.tyreStorage.list.filters.onVehicle)
    await expect(onVehicleRow).toBeVisible()
    await expect(inStorageRow).toHaveCount(0)
    await onVehicleRow.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1115-list-am-fahrzeug-filter-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('status filter menu offers Am Fahrzeug and no Zurückgegeben', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await mockTyreSetListRoutes(page)

    await corePage.navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText(mockTyreSet.label)).toBeVisible({ timeout: 20_000 })

    const trigger = statusFilterTrigger(page)
    await trigger.click()
    const onVehicleOption = page.getByRole('option', {
      name: DE_INVENTORY.tyreStorage.list.filters.onVehicle,
    })
    await expect(onVehicleOption).toBeVisible()
    await expect(page.getByRole('option', { name: 'Zurückgegeben' })).toHaveCount(0)
    await testInfo.attach('aut-1115-status-filter-menu-am-fahrzeug-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  // AUT-1119 scenario 4: on a phone the tyre chips are one-tap targets that wrap instead of widening the page.
  test('WHEN the vehicle page shows tyre chips at 375px THEN each chip is at least 44px high, wraps and does not overflow', async ({ page }, testInfo) => {
    await mockVehiclePageWithTyreChips(page)

    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/vehicles/veh-1')

    const storedChip = page.getByRole('link', { name: "Winter 18\"" })
    const onVehicleChip = page.getByRole('link', { name: "Sommer 17\"" })
    await expect(storedChip).toBeVisible()
    await expect(onVehicleChip).toBeVisible()
    await expect(storedChip).toContainText('QA1130R-R01 · QA1130R-R01-A3')
    await expect(storedChip).toContainText('01.12.2026')

    for (const chip of [storedChip, onVehicleChip]) {
      const box = await chip.boundingBox()
      expect(box!.height, 'chip touch target at 375px').toBeGreaterThanOrEqual(43.5)
      expect(box!.width, 'chip stays inside the screen').toBeLessThanOrEqual(375)
    }
    // The chips wrap: they do not sit side by side beyond the screen.
    const storedBox = (await storedChip.boundingBox())!
    const onVehicleBox = (await onVehicleChip.boundingBox())!
    const sameRow = Math.abs(storedBox.y - onVehicleBox.y) < 8
    expect(sameRow ? storedBox.width + onVehicleBox.width <= 375 : true, 'chips wrap or fit at 375px').toBe(true)
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1119-vehicle-tyre-chips-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  // AUT-1119 scenario 1: the whole chip is a link—clicking its status badge opens that set's detail page.
  test('WHEN the status badge of each chip is clicked THEN the set detail page opens for that set', async ({ page }, testInfo) => {
    const [winterSet, summerSet] = chipSets
    await mockVehiclePageWithTyreChips(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(winterSet) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-2'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(summerSet) }),
    )

    await new AutoCorePage(page, 'Reifenlager').navigate('/vehicles/veh-1')
    await waitForDeNamespace(page, 'inventory')

    const storedChip = page.getByRole('link', { name: "Winter 18\"" })
    await expect(storedChip).toBeVisible()
    await storedChip.getByText(DE_STATUS.IN_STORAGE).click()
    await expect(page).toHaveURL(/\/workshop\/tyre-storage\/tyre-set-1$/)
    await expect(page.getByRole('heading', { level: 1, name: "Winter 18\"" })).toBeVisible()
    await expect(page.getByText(DE_STATUS.IN_STORAGE, { exact: true })).toBeVisible()
    await expect(storageCard(page).getByText(detailField('bin', 'QA1130R-R01-A3'))).toBeVisible()
    await expect(page.getByText(detailField('location', 'QA1130R-R01'))).toBeVisible()
    await expect(page.getByText(detailField('plannedSwap', '01.12.2026'))).toBeVisible()
    await waitForRouteFade(page)
    await testInfo.attach('aut-1119-chip-status-badge-opens-set-winter', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.goBack()
    const onVehicleChip = page.getByRole('link', { name: "Sommer 17\"" })
    await expect(onVehicleChip).toBeVisible()
    await onVehicleChip.getByText(DE_STATUS.ON_VEHICLE).click()
    await expect(page).toHaveURL(/\/workshop\/tyre-storage\/tyre-set-2$/)
    await expect(page.getByRole('heading', { level: 1, name: "Sommer 17\"" })).toBeVisible()
    await expect(page.getByText(DE_STATUS.ON_VEHICLE, { exact: true })).toBeVisible()
    await waitForRouteFade(page)
    await testInfo.attach('aut-1119-chip-status-badge-opens-set-sommer', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  // AUT-1119 scenario 5: Bearbeiten opens the edit dialog in place instead of navigating.
  test('WHEN Bearbeiten is clicked on the customer card THEN the edit dialog opens and the URL does not change', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockCustomerDetailResponse({ id: 'cust-1', first_name: 'Max', last_name: 'Muster' })),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-customer/cust-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: chipSets }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1/activity'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1/notes'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }]),
      }),
    )

    await new AutoCorePage(page, 'Reifenlager').navigate('/customers/cust-1')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByRole('link', { name: "Winter 18\"" })).toBeVisible()

    const urlBefore = page.url()
    await page.getByRole('button', { name: DE_INVENTORY.tyreStorage.summary.edit }).first().click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('heading', { name: DE_INVENTORY.tyreStorage.form.editTitle })).toBeVisible()
    await expect(dialog.locator('input').first()).toHaveValue("Winter 18\"")
    await expect(page).toHaveURL(urlBefore)
    await testInfo.attach('aut-1119-customer-bearbeiten-dialog', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  // AUT-1119 anti-criterion: the work-order Reifenlager embed is read-only—chips without any Bearbeiten control.
  test('WHEN the work order shows the Reifenlager embed THEN chips render without a Bearbeiten control', async ({ page }, testInfo) => {
    const order = createMockWorkshopOrder({ id: 'wo-aut1119', order_number: 'WO-2026-1119' })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(order) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/estimates`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/communications`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/mechanic-findings`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop-orders/${order.id}/tyre-measurements`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/by-vehicle/${order.vehicle.id}`), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: chipSets }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'e2e-site-id', name: 'Wien', code: 'WIE' }]) }),
    )

    await new AutoCorePage(page, 'Reifenlager').navigate(`/workshop/orders/${order.id}`)
    await waitForDeNamespace(page, 'inventory')

    const embed = page.locator('div.border-t').filter({
      has: page.getByRole('heading', { level: 2, name: DE_INVENTORY.tyreStorage.summary.title }),
    })
    await expect(embed.getByRole('heading', { level: 2, name: DE_INVENTORY.tyreStorage.summary.title })).toBeVisible()
    await expect(embed.getByRole('link', { name: "Winter 18\"" })).toBeVisible()
    await expect(embed.getByRole('link', { name: "Sommer 17\"" })).toBeVisible()
    await expect(embed.getByRole('button', { name: DE_INVENTORY.tyreStorage.summary.edit })).toHaveCount(0)
    await expect(embed.getByRole('button', { name: DE_INVENTORY.tyreStorage.summary.addSet })).toHaveCount(0)
    await embed.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1119-work-order-readonly-no-bearbeiten', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  async function mockTyreSetOrderPickerRoutes(page: import('@playwright/test').Page) {
    const order = {
      ...createMockWorkshopOrder({ id: 'wo-aut1127', order_number: 'WO-2026-0074', status: 'SCHEDULED' }),
      bay_id: 'bay-1',
      scheduled_start_at: '2026-12-02T09:00:00.000Z',
      createdAt: '2026-11-01T08:00:00.000Z',
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...mockTyreSet, status: 'RETURNED', locationId: null }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }]),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [{ id: 'bay-1', name: 'Bühne 1' }] }),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
      const url = new URL(route.request().url())
      const matchesVehicle = url.searchParams.get('vehicleId') === 'veh-1'
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(matchesVehicle ? [order] : [])),
      })
    })
  }

  // AUT-1127 scenario 3: Einlagern preselects the vehicle's order when its appointment is today.
  test('WHEN Einlagern opens for a vehicle with an appointment today THEN that order is preselected', async ({ page }, testInfo) => {
    await page.clock.setFixedTime(new Date('2026-12-02T09:00:00+01:00'))
    await mockTyreSetOrderPickerRoutes(page)

    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByRole('heading', { name: "Winter 18\"" })).toBeVisible({
      timeout: 15_000,
    })

    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
    const orderCombobox = page.getByRole('combobox', { name: EINLAGERN.order })
    await expect(orderCombobox).toBeVisible()
    await expect(orderCombobox).toContainText('WO-2026-0074')
    await expect(orderCombobox).toContainText('02.12.2026')
    await testInfo.attach('aut-1127-order-picker-preselected-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.keyboard.press('Escape')
    await expect(orderCombobox).toBeHidden()
    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
    await einlagernStep(page, 'storage').click()
    await expect(orderCombobox).toBeVisible()
    await expect(orderCombobox).toContainText('WO-2026-0074')
    await expect(orderCombobox).toContainText('02.12.2026')
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1127-order-picker-preselected-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  // AUT-1127 scenario 5: WorkshopOrderPicker shows order number + appointment date and >= 44px touch targets at 375px.
  test('WHEN the order picker is opened at 375px THEN options show order number + appointment date and are >= 44px', async ({ page }, testInfo) => {
    await mockTyreSetOrderPickerRoutes(page)

    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByRole('heading', { name: "Winter 18\"" })).toBeVisible({
      timeout: 15_000,
    })
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()

    const orderCombobox = page.getByRole('combobox', { name: EINLAGERN.order })
    await expect(orderCombobox).toBeVisible()
    await orderCombobox.click()

    const option = page.getByRole('option', { name: /WO-2026-0074/ })
    await expect(option).toBeVisible()
    await expect(option).toContainText('02.12.2026')
    await expect(option).not.toContainText('01.11.2026')
    await testInfo.attach('aut-1127-order-picker-open-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.keyboard.press('Escape')
    await expect(option).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(orderCombobox).toBeHidden()

    await page.setViewportSize({ width: 375, height: 812 })
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
    await einlagernStep(page, 'storage').click()
    await expect(orderCombobox).toBeVisible()
    await orderCombobox.click()

    await expect(option).toBeVisible()
    const box = await option.boundingBox()
    expect(box!.height, 'order picker option touch target at 375px').toBeGreaterThanOrEqual(43.5)
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1127-order-picker-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the QA winter set is printed THEN the German label shows storage and the worst measured tread', async ({ page }, testInfo) => {
    const tag = await openTyreSetForPrint(page, {
      ...qaPrintTyreSet,
      latestMeasurement: {
        ...measurement,
        worstStatus: 'GOOD',
        wheels: measurement.wheels.map((wheel, index) => ({
          ...wheel,
          dot: index < 2 ? '1220' : '3521',
          evaluation: {
            ...wheel.evaluation,
            status: 'GOOD',
            reasonCodes: [],
            minimumTreadMm: index === 3 ? 5.5 : 6,
          },
        })),
      },
    })
    await page.emulateMedia({ media: 'print' })
    for (const row of [
      'Filiale Wien', 'Max Muster', 'W-1130QA', '18" · W-1130QA', 'Winter',
      'Regal: QA1130R-R01', 'Lagerplatz: QA1130R-R01-A3', 'DOT: 1220 · 3521',
      'Profil: 5,5 mm · Gut', 'Eingelagert am: 15.04.2026',
    ]) {
      await expect(tag.getByText(row, { exact: true })).toBeVisible()
    }
    await attachPrintLabel(page, testInfo, tag, 'aut-1121-print-tag-qa-winter-de')
  })

  for (const [season, label] of [['WINTER', 'Winter'], ['SUMMER', 'Summer'], ['ALL_SEASON', 'All-season']] as const) {
    test(`WHEN a ${season} set is printed in English THEN the label shows ${label}`, async ({ page }, testInfo) => {
      await page.addInitScript((key: string) => {
        window.localStorage.setItem(key, 'en')
      }, UI_LANGUAGE_STORAGE_KEY)
      const tag = await openTyreSetForPrint(page, { ...qaPrintTyreSet, season })
      await page.emulateMedia({ media: 'print' })
      await expect(page.locator('html')).toHaveAttribute('lang', 'en')
      await expect(tag.getByText(label, { exact: true })).toBeVisible()
      await expect(tag.getByText(season, { exact: true })).toHaveCount(0)
      await attachPrintLabel(page, testInfo, tag, `aut-1121-print-tag-${label.toLowerCase()}-en`)
    })
  }

  test('WHEN a set without a measurement is printed THEN the German label omits DOT and tread', async ({ page }, testInfo) => {
    const tag = await openTyreSetForPrint(page, qaPrintTyreSet)
    await page.emulateMedia({ media: 'print' })
    for (const row of [
      'Filiale Wien', 'Max Muster', 'W-1130QA', '18" · W-1130QA', 'Winter',
      'Regal: QA1130R-R01', 'Lagerplatz: QA1130R-R01-A3', 'Eingelagert am: 15.04.2026',
    ]) {
      await expect(tag.getByText(row, { exact: true })).toBeVisible()
    }
    await expect(tag.getByText(/^(DOT|Profil):/)).toHaveCount(0)
    await attachPrintLabel(page, testInfo, tag, 'aut-1121-print-tag-no-measurement-de')
  })

  // AUT-1121 scenario 4: print media shows only the A6 label; @page removes the browser margins.
  test('WHEN print media is emulated THEN only the tyre label is visible and an @page rule sets A6 without margins', async ({ page }, testInfo) => {
    const tag = await openTyreSetForPrint(page, { ...mockTyreSet, latestMeasurement: measurement })
    await expect(tag).toBeHidden()

    await page.emulateMedia({ media: 'print' })
    await expect(tag).toBeVisible()
    await expect(tag).toContainText('Winter')
    await expect(tag).toContainText('Regal: RACK-A')
    await expect(tag).toContainText('Lagerplatz: R3-F2-07')
    await expect(tag).toContainText('DOT: 1220')
    await expect(tag).toContainText('Profil: 3,5 mm · Grenzwertig')
    await expect(tag).toContainText('Eingelagert am: 01.01.2026')
    await expect(tag).toContainText('Filiale Wien')
    for (const section of await page.locator('.tyre-set-detail .no-print').all()) {
      await expect(section).toBeHidden()
    }
    await expect(page.locator('h1')).toBeHidden()

    const printRules = await page.evaluate(() => {
      let pageRuleCss: string | null = null
      for (const sheet of document.styleSheets) {
        try {
          for (const rule of sheet.cssRules) {
            const candidates = rule instanceof CSSMediaRule ? [...rule.cssRules] : [rule]
            for (const inner of candidates) {
              if (inner instanceof CSSPageRule) {
                pageRuleCss = inner.cssText
              }
            }
          }
        } catch {
          // Cross-origin sheets expose no cssRules; the label style is same-origin.
        }
      }
      // Chromium omits the size descriptor from CSSPageRule.cssText, so read it from the declared style.
      const declared = [...document.querySelectorAll('style')]
        .map((element) => element.textContent ?? '')
        .find((text) => text.includes('@page'))
      return { pageRuleCss, declared: declared ?? null }
    })
    expect(printRules.pageRuleCss).toContain('margin: 0px')
    expect(printRules.declared).toContain('size: A6')
    await testInfo.attach('aut-1121-print-tag-print-media-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.emulateMedia({ media: 'screen' })
    await page.setViewportSize({ width: 375, height: 812 })
    await expect(tag).toBeHidden()
    const printButton = page.getByRole('button', { name: DE_INVENTORY.actions.printTag })
    await expect(printButton).toBeVisible()
    const box = await printButton.boundingBox()
    expect(box!.height, 'print button touch target at 375px').toBeGreaterThanOrEqual(43.5)
    await printButton.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1121-print-tag-screen-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1114: TyreSetDetailPage shows DetailSkeleton while API is pending', () => {
  test('Scenario 6: delayed tyre-set API shows DetailSkeleton immediately instead of plain loading text (1280px + 375px)', async ({ page }, testInfo) => {
    let releaseTyreSet!: () => void
    const tyreSetGate = new Promise<void>((resolve) => {
      releaseTyreSet = resolve
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      await tyreSetGate
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockTyreSet),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/workshop/tyre-storage/tyre-set-1')

    const skeleton = page.locator('#main-content [role="status"][aria-busy="true"]:visible')
    await expect(skeleton).toBeVisible()
    await expect(skeleton.locator('.animate-pulse').first()).toBeVisible()
    await expect(page.locator('#main-content p:has-text("Reifensatz wird geladen…")')).toHaveCount(0)

    await testInfo.attach('aut-1114-tyre-detail-skeleton-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(skeleton).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1114-tyre-detail-skeleton-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    releaseTyreSet()
    await expect(page.getByRole('heading', { name: 'Winter 18"' })).toBeVisible({ timeout: 15_000 })
  })
})

test.describe('AUT-1162: Kompakte Texte on tyre-set detail', () => {
  const allGoodMeasurement = {
    ...measurement,
    worstStatus: 'GOOD' as const,
    wheels: measurement.wheels.map((w) => ({
      ...w,
      treadInnerMm: 7,
      treadMiddleMm: 7.5,
      treadOuterMm: 7,
      season: 'WINTER' as const,
      winterMarking: 'ALPINE' as const,
      brand: 'Continental',
      model: 'WinterContact',
      size: '225/45 R18',
      dot: '1220',
      evaluation: {
        ...w.evaluation,
        status: 'GOOD' as const,
        reasonCodes: [],
        minimumTreadMm: 7,
      },
    })),
  }

  async function mockDetailRoutes(page: Page, latestMeasurement: typeof measurement) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), (route) => {
      if (route.request().method() !== 'GET') return route.continue()
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...mockTyreSet, latestMeasurement }),
      })
    })
  }

  test('WHEN tyre-set detail has all-OK measurements THEN set fields appear once, wheels stay distinguishable, and OK sentence is absent (DE 1280 + 375)', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await mockDetailRoutes(page, allGoodMeasurement)

    await page.setViewportSize({ width: 1280, height: 900 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await waitForDeNamespace(page, 'workshop')

    const summary = page.getByTestId('tyre-report-set-summary')
    await expect(summary).toBeVisible({ timeout: 20_000 })
    const setLabels = [
      deWorkshop.tyreReport.fields.brand,
      deWorkshop.tyreReport.fields.model,
      deWorkshop.tyreReport.fields.size,
      deWorkshop.tyreReport.fields.dot,
      deWorkshop.tyreReport.fields.season,
      deWorkshop.tyreReport.fields.construction,
      deWorkshop.tyreReport.fields.winterMarking,
      deWorkshop.tyreReport.ageLabel,
    ]
    for (const label of setLabels) {
      await expect(summary.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(page.getByText(deEnums.tyreMeasurementStatus.GOOD)).toHaveCount(0)

    const layout = page.getByTestId('tyre-wheel-layout')
    for (const pos of ['FL', 'FR', 'RL', 'RR'] as const) {
      const card = layout.getByRole('article', { name: deWorkshop.tyreReport.positions[pos], exact: true })
      await expect(card).toBeVisible()
      for (const label of setLabels) {
        await expect(card.getByText(label, { exact: true })).toHaveCount(0)
      }
    }

    await expectNoPageScroll(page)
    await summary.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1162-tyre-set-detail-ok-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(summary).toBeVisible()
    await summary.scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1162-tyre-set-detail-ok-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN a wheel has a warning and differing DOT/size THEN that wheel shows the warning and override without the OK sentence', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const mixedMeasurement = {
      ...allGoodMeasurement,
      worstStatus: 'RECOMMENDED' as const,
      wheels: allGoodMeasurement.wheels.map((w) =>
        w.position === 'FR'
          ? {
              ...w,
              dot: '0524',
              size: '235/45 R18',
              treadMiddleMm: 3.5,
              evaluation: {
                ...w.evaluation,
                status: 'RECOMMENDED' as const,
                reasonCodes: ['TREAD_REPLACEMENT_RECOMMENDED' as const],
                minimumTreadMm: 3.5,
                dot: { ...w.evaluation.dot!, ageMonths: 24, minimumAgeMonths: 24 },
              },
            }
          : w,
      ),
    }
    await mockDetailRoutes(page, mixedMeasurement)

    await page.setViewportSize({ width: 1280, height: 900 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await waitForDeNamespace(page, 'workshop')

    const layout = page.getByTestId('tyre-wheel-layout')
    const fr = layout.getByRole('article', { name: deWorkshop.tyreReport.positions.FR, exact: true })
    const fl = layout.getByRole('article', { name: deWorkshop.tyreReport.positions.FL, exact: true })
    await expect(fr).toBeVisible({ timeout: 20_000 })
    await expect(fr).toContainText(deEnums.tyreMeasurementStatus.RECOMMENDED)
    await expect(fr).toContainText(deWorkshop.tyreReport.reasons.TREAD_REPLACEMENT_RECOMMENDED)
    await expect(fr).toContainText('0524')
    await expect(fr).toContainText('235/45 R18')
    await expect(fl).not.toContainText('1220')
    await expect(fl).not.toContainText('225/45 R18')
    await expect(page.getByText(deEnums.tyreMeasurementStatus.GOOD)).toHaveCount(0)

    await expectNoPageScroll(page)
    await fr.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1162-tyre-set-detail-warning-override-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await fr.scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1162-tyre-set-detail-warning-override-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN viewed in EN at 375 and 1280 THEN set fields appear once, OK sentence is absent and layout does not overflow', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.addInitScript(
      ([key, lang]) => {
        localStorage.setItem(key, lang)
      },
      [UI_LANGUAGE_STORAGE_KEY, 'en'] as const,
    )
    await mockDetailRoutes(page, allGoodMeasurement)

    await page.setViewportSize({ width: 1280, height: 900 })
    await new AutoCorePage(page, 'Tyre Storage').navigate('/workshop/tyre-storage/tyre-set-1')

    const summary = page.getByTestId('tyre-report-set-summary')
    await expect(summary).toBeVisible({ timeout: 20_000 })
    const enSetLabels = [
      enWorkshop.tyreReport.fields.brand,
      enWorkshop.tyreReport.fields.model,
      enWorkshop.tyreReport.fields.size,
      enWorkshop.tyreReport.fields.dot,
      enWorkshop.tyreReport.fields.season,
      enWorkshop.tyreReport.fields.construction,
      enWorkshop.tyreReport.fields.winterMarking,
      enWorkshop.tyreReport.ageLabel,
    ]
    for (const label of enSetLabels) {
      await expect(summary.getByText(label, { exact: true })).toBeVisible()
    }
    await expect(page.getByText(enEnums.tyreMeasurementStatus.GOOD)).toHaveCount(0)

    const layout = page.getByTestId('tyre-wheel-layout')
    for (const pos of ['FL', 'FR', 'RL', 'RR'] as const) {
      const card = layout.getByRole('article', { name: enWorkshop.tyreReport.positions[pos], exact: true })
      await expect(card).toBeVisible()
      for (const label of enSetLabels) {
        await expect(card.getByText(label, { exact: true })).toHaveCount(0)
      }
    }

    await expectNoPageScroll(page)
    await summary.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-1162-tyre-set-detail-ok-en-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(summary).toBeVisible()
    await summary.scrollIntoViewIfNeeded()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1162-tyre-set-detail-ok-en-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('WHEN Cmd+K opens on tyre set detail at 1280 and 375 px THEN registry actions appear and dispose opens the dialog', async ({ page }, testInfo) => {
    await mockDetailRoutes(page, allGoodMeasurement)

    await page.setViewportSize({ width: 1280, height: 900 })
    await new AutoCorePage(page, 'Tyre Storage').navigate('/workshop/tyre-storage/tyre-set-1')
    await expect(page.locator('[data-action-id="tyreSet.dispose"]')).toBeVisible()

    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog')
    await expect(palette.getByText(deNav.globalSearch.contextActions.heading)).toBeVisible()
    const disposeOption = palette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.dispose) })
    await expect(disposeOption).toBeVisible()
    await disposeOption.click()
    const disposeDialog = page.getByRole('dialog', { name: DE_INVENTORY.tyreStorage.actionDialog.dispose })
    await expect(disposeDialog).toBeVisible()
    await testInfo.attach('tyre-storage-cmdk-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.keyboard.press('Escape')
    await expect(disposeDialog).toBeHidden()

    await page.setViewportSize({ width: 375, height: 812 })
    await page.keyboard.press('ControlOrMeta+k')
    const narrowPalette = page.getByRole('dialog')
    await expect(narrowPalette.getByText(deNav.globalSearch.contextActions.heading)).toBeVisible()
    await narrowPalette.getByRole('option', { name: new RegExp(DE_INVENTORY.actions.dispose) }).click()
    await expect(page.getByRole('dialog', { name: DE_INVENTORY.tyreStorage.actionDialog.dispose })).toBeVisible()
    await testInfo.attach('tyre-storage-cmdk-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('AUT-1122: Reifenlager list mobile cards, collapsible filters, and URL state', () => {
  test('WHEN the list is shown at 390x844 THEN the first card is in viewport with plate, status, Regal / Platz and date, no 375px overflow, and no Filter button at 1280px', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const storedWithRack = {
      ...mockTyreSet,
      locationCode: 'QA1130R-R01',
      binLabel: 'QA1130R-R01-A3',
      plannedSwapOn: '2026-03-01',
    }
    const rackNoBin = {
      ...mockTyreSet,
      id: 'tyre-set-2',
      label: 'Ganzjahres 17"',
      locationCode: 'QA1130R-R02',
      binLabel: null,
      vehiclePlate: 'T-1130QA',
      plannedSwapOn: '2026-04-15',
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([
          { id: 'loc-1', code: 'QA1130R-R01', name: 'QA1130R Regal 01', type: 'customer_storage' },
        ]),
      }),
    )
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [storedWithRack, rackNoBin] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )

    await page.setViewportSize({ width: 390, height: 844 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')

    const firstCard = page.locator('[data-table-row="true"]').first()
    await expect(firstCard).toBeVisible({ timeout: 20_000 })
    await expect(firstCard).toBeInViewport()
    await expect(firstCard).toContainText('Winter 18"')
    await expect(firstCard).toContainText(DE_STATUS.IN_STORAGE)
    await expect(firstCard).toContainText('Demo Kunde · W-TEST-1')
    await expect(firstCard).toContainText('QA1130R-R01 · QA1130R-R01-A3 · 01.03.2026')
    await expectNoPageScroll(page)
    await waitForRouteFade(page)
    await testInfo.attach('aut-1122-list-mobile-390-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    const plateSearch = page.getByPlaceholder(DE_INVENTORY.tyreStorage.list.filters.searchPlateVin)
    await expect(plateSearch).toBeVisible()
    await expect(firstCard).toBeVisible()
    expect(await placeholderFits(plateSearch), 'plate placeholder fits at 375px').toBe(true)
    const plateBox = await plateSearch.boundingBox()
    expect(plateBox!.height, 'plate search touch target at 375px').toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1122-list-mobile-375-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await expect(page.getByRole('button', { name: /^Filter/ })).toBeHidden()
    await expect(page.getByText('QA1130R-R01 · QA1130R-R01-A3')).toBeVisible()
    await expect(page.getByText('QA1130R-R02')).toBeVisible()
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1122-list-desktop-1280-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const location = filterControlAfterLabel(page, DE_INVENTORY.tyreStorage.list.filters.location)
    await location.click()
    const lagerortOption = page.getByRole('option', { name: 'QA1130R-R01 · QA1130R Regal 01' })
    await expect(lagerortOption).toBeVisible()
    await testInfo.attach('aut-1122-lagerort-option-1280-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN status Eingelagert and plate W-1130QA are in the URL THEN reload keeps both', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    )
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [mockTyreSet] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )

    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Reifenlager').navigate(
      '/workshop/tyre-storage?status=IN_STORAGE&plate=W-1130QA',
    )
    await waitForDeNamespace(page, 'inventory')

    const plate = page.getByPlaceholder(DE_INVENTORY.tyreStorage.list.filters.searchPlateVin)
    const status = statusFilterTrigger(page)
    const inStorage = DE_INVENTORY.tyreStorage.list.filters.inStorage
    await expect(plate).toHaveValue('W-1130QA')
    await expect(status).toContainText(inStorage)

    await page.reload()
    await waitForDeNamespace(page, 'inventory')
    await expect(page).toHaveURL(/status=IN_STORAGE/)
    await expect(page).toHaveURL(/plate=W-1130QA/)
    await expect(plate).toHaveValue('W-1130QA')
    await expect(status).toBeVisible()
    await expect(status).toContainText(inStorage)
    await expectNoPageScroll(page)
    await waitForRouteFade(page)
    await testInfo.attach('aut-1122-list-filters-reload-1280-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(plate).toHaveValue('W-1130QA')
    await page.getByTestId('tyre-filters-toggle').click()
    await expect(status).toBeVisible()
    await expect(status).toContainText(inStorage)
    const plateBox = await plate.boundingBox()
    const statusBox = await status.boundingBox()
    expect(plateBox!.height, 'plate field touch target at 375px').toBeGreaterThanOrEqual(44)
    expect(statusBox!.height, 'status control touch target at 375px').toBeGreaterThanOrEqual(44)
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1122-list-filters-reload-375-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
  test('AUT-1199: WHEN a set is searched by TS-000042 THEN the list requests the number filter and shows the set', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const listQueries: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), (route) => {
      if (route.request().method() !== 'GET') return route.continue()
      const url = new URL(route.request().url())
      listQueries.push(url.search)
      const found = url.searchParams.get('search') === 'TS-000042'
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(found ? [mockTyreSet] : [])),
      })
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage?plate=TS-000042')
    await waitForDeNamespace(page, 'inventory')
    const row = page.locator('[data-table-row="true"]').first()
    await expect(row).toContainText('Winter 18"')
    await expect(row).toContainText('TS-000042')
    expect(listQueries.some((query) => query.includes('search=TS-000042') && !query.includes('vehicleSearch'))).toBe(true)
    await expectNoPageScroll(page)
    await waitForRouteFade(page)
    await testInfo.attach('tyre-set-number-search-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await expect(row).toBeVisible()
    await expect(row).toContainText('TS-000042')
    await expectNoPageScroll(page)
    await testInfo.attach('tyre-set-number-search-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})


test.describe('AUT-1130: one-step Einlagern flow', () => {
  const customer = createMockCustomerDetailResponse({
    id: 'cust-1130', first_name: 'Anna', last_name: 'Berger', email: 'anna.berger@example.com',
    vehicles: [{ id: 'veh-1130', make: 'VW', model: 'Golf', year: 2019, plate: 'W-1130R' }],
  })
  const newSet = {
    ...mockTyreSet, id: 'tyre-set-new', label: 'Winter W-1130R', status: 'IN_STORAGE', locationId: 'loc-r01',
    locationCode: 'QA1130R-R01', vehicleId: 'veh-1130', vehiclePlate: 'W-1130R', customerName: 'Anna Berger',
  }

  type Created = { body: Record<string, unknown>; idempotencyKey: string | undefined }

  /** Routes for the list, the pickers, the one create request and the detail page the flow redirects to. */
  async function mockEinlagernRoutes(page: Page, role = 'ADMIN') {
    await page.addInitScript((activeRole) => {
      localStorage.setItem('e2e-active-role', activeRole)
    }, role)
    await mockTyreSetListRoutes(page)
    const created: Created[] = []
    const checkIns: string[] = []
    const json = (route: import('@playwright/test').Route, body: unknown, status = 200) =>
      route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      created.push({
        body: route.request().postDataJSON() as Record<string, unknown>,
        idempotencyKey: route.request().headers()['idempotency-key'],
      })
      return json(route, newSet, 201)
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-new'), (route) => json(route, newSet))
    await page.route(/\/api\/tyre-sets\/[^/]+\/check-in$/, (route) => {
      checkIns.push(route.request().url())
      return json(route, newSet)
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1130'), (route) => json(route, { data: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) => json(route, {
      recommendationOverrides: {}, summerSwapMonth: 4, summerSwapDay: 15, winterSwapMonth: 10, winterSwapDay: 15,
      dueForSwapDays: 14, tyreQrScanEnabled: false, tyrePrepareListEnabled: false, tyreStorageReceiptEnabled: false,
      prepareLeadWorkingDays: 2,
    }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => json(route, [
      { id: 'loc-r01', code: 'QA1130R-R01', name: 'QA1130R-R01', type: 'customer_storage' },
      { id: 'loc-r02', code: 'QA1130R-R02', name: 'QA1130R-R02', type: 'customer_storage' },
    ]))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => json(route, createMockListResponse([customer])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1130'), (route) => json(route, customer))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => json(route, createMockListResponse([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => json(route, { data: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
      json(route, [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }]))
    return { created, checkIns }
  }

  async function openFlowFromList(page: Page) {
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.tyreSet, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: EINLAGERN.title })
    await expect(dialog).toBeVisible()
    return dialog
  }

  async function pickCustomerAndSeason(page: Page, dialog: Locator) {
    await dialog.getByRole('combobox', { name: new RegExp(EINLAGERN.customer) }).click()
    await page.getByRole('option', { name: /Anna Berger/ }).click()
    await expect(dialog.getByLabel(EINLAGERN.vehicle)).toHaveValue('veh-1130')
    await dialog.getByLabel(EINLAGERN.season).selectOption('WINTER')
    await expect(dialog.getByLabel(EINLAGERN.label)).toHaveValue('Winter W-1130R')
  }

  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    test(`WHEN an ADMIN opens + Reifensatz without a customer filter and saves THEN one POST /tyre-sets stores the set, a toast shows and the detail opens (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const { created, checkIns } = await mockEinlagernRoutes(page)
      const dialog = await openFlowFromList(page)
      await expect(dialog.getByLabel(EINLAGERN.vehicle)).toBeDisabled()
      await testInfo.attach(`aut-1130-einlagern-flow-empty-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await pickCustomerAndSeason(page, dialog)
      if (viewport.width < 768) await dialog.getByRole('button', { name: EINLAGERN.next }).click()
      else await einlagernStep(page, 'measurement').click()
      await expect(einlagernStep(page, 'measurement')).toHaveAttribute('aria-current', 'step')
      await dialog.getByLabel(`${deWorkshop.tyreReport.axles.front} ${deWorkshop.tyreReport.fields.brand}`).fill('Conti')
      await fillEinlagernTreads(page)
      await testInfo.attach(`aut-1130-einlagern-flow-measurement-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      if (viewport.width < 768) await einlagernStep(page, 'storage').click()
      await dialog.getByRole('combobox', { name: EINLAGERN.rack }).click()
      await page.getByRole('option', { name: /QA1130R-R01/ }).click()
      await testInfo.attach(`aut-1130-einlagern-flow-storage-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: EINLAGERN.submit }).click()

      await expect(page.getByText(EINLAGERN.success)).toBeVisible()
      await expect(page).toHaveURL(/\/workshop\/tyre-storage\/tyre-set-new$/)
      await expect(page.getByRole('heading', { name: newSet.label, exact: true })).toBeVisible()
      expect(created).toHaveLength(1)
      expect(created[0].idempotencyKey).toBeTruthy()
      expect(created[0].body).toMatchObject({
        customerId: 'cust-1130', vehicleId: 'veh-1130', season: 'WINTER', locationId: 'loc-r01', label: 'Winter W-1130R',
      })
      expect(created[0].body.wheels).toHaveLength(4)
      expect(created[0].body.wheels).toContainEqual(expect.objectContaining({ position: 'FL', treadMiddleMm: 4.5, season: 'WINTER' }))
      expect(checkIns).toEqual([])
      await testInfo.attach(`aut-1130-einlagern-success-detail-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN the flow is shown at 390px THEN every checkbox hit area is at least 44px and the save button stays in the viewport on the measurement step', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await mockEinlagernRoutes(page)
    const dialog = await openFlowFromList(page)
    await pickCustomerAndSeason(page, dialog)
    await dialog.getByRole('button', { name: EINLAGERN.next }).click()

    const checkboxes = dialog.getByRole('checkbox')
    expect(await checkboxes.count()).toBeGreaterThan(0)
    for (const box of await checkboxes.all()) {
      const hit = await box.locator('xpath=ancestor::label[1]').boundingBox()
      expect(hit?.height, 'checkbox label height').toBeGreaterThanOrEqual(43.5)
      expect(hit?.width, 'checkbox label width').toBeGreaterThanOrEqual(43.5)
    }
    await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeInViewport({ ratio: 1 })
    await expectNoPageScroll(page)
    await testInfo.attach('aut-1130-einlagern-checkboxes-save-pinned-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the flow is shown at 1280x800 THEN the dialog is not taller than the viewport and the save button is visible', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockEinlagernRoutes(page)
    const dialog = await openFlowFromList(page)
    await pickCustomerAndSeason(page, dialog)
    const box = await page.getByRole('dialog', { name: EINLAGERN.title }).boundingBox()
    expect(box!.height).toBeLessThanOrEqual(800)
    await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-1130-einlagern-dialog-height-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    test(`WHEN the vehicle has an earlier set of the same season THEN the axle details show as a summary and the tread inputs stay empty (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await mockEinlagernRoutes(page)
      const earlierSet = {
        ...newSet, id: 'tyre-set-old', status: 'ON_VEHICLE', season: 'WINTER',
        latestMeasurement: {
          ...measurement,
          wheels: measurement.wheels.map((wheel) => ({
            ...wheel, season: 'WINTER', brand: 'Conti', model: 'WC', size: '205/55 R16', dot: '2321',
          })),
        },
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1130'), (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [earlierSet] }) }))
      const dialog = await openFlowFromList(page)
      await pickCustomerAndSeason(page, dialog)
      if (viewport.width < 768) await dialog.getByRole('button', { name: EINLAGERN.next }).click()
      else await einlagernStep(page, 'measurement').click()

      await expect(dialog.getByTestId('axle-detail-summary').first()).toContainText('Conti WC 205/55 R16 · DOT 2321')
      for (const position of ['FL', 'FR', 'RL', 'RR'] as const) {
        await expect(page.getByLabel(`${TREAD_LABEL[position]} ${TREAD_FIELD}`)).toHaveValue('')
      }
      await testInfo.attach(`aut-1130-einlagern-prefill-summary-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN the user closes the flow with edits THEN the discard dialog shows and Abbrechen keeps the values (${viewport.width})`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      await mockEinlagernRoutes(page)
      const dialog = await openFlowFromList(page)
      await pickCustomerAndSeason(page, dialog)
      await dialog.getByRole('button', { name: /Schließen|Close/ }).first().click()

      const discard = page.getByRole('alertdialog')
      await expect(discard).toBeVisible()
      await expect(discard).toContainText(EINLAGERN.discard.title)
      await testInfo.attach(`aut-1130-einlagern-discard-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await discard.getByRole('button', { name: EINLAGERN.discard.keep }).click()
      await expect(discard).toHaveCount(0)
      await expect(dialog.getByLabel(EINLAGERN.label)).toHaveValue('Winter W-1130R')
      await expect(dialog.getByLabel(EINLAGERN.season)).toHaveValue('WINTER')
      await testInfo.attach(`aut-1130-einlagern-discard-kept-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN a TECH user opens the Reifenlager list and Cmd+K THEN there is no create entry point and no Reifensatz einlagern action', async ({ page }, testInfo) => {
    await mockEinlagernRoutes(page, 'TECH')
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.locator('[data-action-id="tyreSet.create"]')).toHaveCount(0)
    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.tyreSet, exact: true })).toHaveCount(0)

    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog')
    await expect(palette).toBeVisible()
    await palette.getByRole('combobox').fill('Reifensatz')
    await expect(palette.getByRole('option', { name: new RegExp(deNav.globalSearch.quickActions.createTyreSet.label) })).toHaveCount(0)
    await testInfo.attach('aut-1130-tech-no-create-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN an ADMIN picks Reifensatz einlagern in Cmd+K THEN the same flow opens', async ({ page }, testInfo) => {
    await mockEinlagernRoutes(page)
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await page.keyboard.press('ControlOrMeta+k')
    const palette = page.getByRole('dialog')
    await palette.getByRole('combobox').fill('Reifensatz')
    await palette.getByRole('option', { name: new RegExp(deNav.globalSearch.quickActions.createTyreSet.label) }).click()
    await expect(page.getByRole('dialog', { name: EINLAGERN.title })).toBeVisible()
    await testInfo.attach('aut-1130-cmdk-opens-flow-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-2091: recorded set data without measurement', () => {
  const importedSet = {
    ...mockTyreSet,
    season: 'WINTER',
    rimType: 'STEEL',
    brand: 'Michelin',
    model: 'Primacy 4+',
    dotCodes: ['2423'],
    treadDepthMm: { FL: 3.2, FR: 3.2, RL: 3.5, RR: 3.5 },
    conditionNotes: 'Profil knapp, Erneuerung empfehlen',
    latestMeasurement: null,
    recordedEvaluation: Object.fromEntries(
      (['FL', 'FR', 'RL', 'RR'] as const).map((position) => [
        position,
        { status: 'URGENT', reasonCodes: ['AT_WINTER_TREAD_INSUFFICIENT'], dot: { ageMonths: 38, minimumAgeMonths: 38, productionWeek: 24, productionYear: 2023 } },
      ]),
    ),
  }

  async function openDetail(page: Page, tyreSet: typeof importedSet) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ json: [] }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), (route) =>
      route.fulfill({ json: tyreSet }),
    )
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
    return page.getByTestId('tyre-set-recorded-data')
  }

  for (const [width, height] of [[1280, 900], [375, 812]] as const) {
    test(`WHEN a set has no measurement THEN brand, model, DOT, tread per wheel, condition, count and rim show with low tread marked (DE ${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height })
      const card = await openDetail(page, importedSet)
      await expect(card).toContainText('Michelin Primacy 4+')
      await expect(card).toContainText('2423')
      await expect(card).toContainText('Stahl')
      await expect(card).toContainText('Profil knapp, Erneuerung empfehlen')
      await expect(card.getByText(/Vorne links: 3,2 mm/)).toHaveAttribute('data-tread-status', 'URGENT')
      await expect(card.getByText('2423 · 38 Monate')).toBeVisible()
      await expect(page.getByText(deWorkshop.tyreReport.empty)).toBeVisible()
      await expectNoPageScroll(page)
      await card.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-2091-recorded-data-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    })
  }

  test('WHEN a set has no measurement THEN the recorded-data card renders in English (EN 375)', async ({ page }, testInfo) => {
    await page.addInitScript(([key]) => window.localStorage.setItem(key, 'en'), [UI_LANGUAGE_STORAGE_KEY])
    await page.setViewportSize({ width: 375, height: 812 })
    const card = await openDetail(page, importedSet)
    await expect(card).toContainText('Recorded set data')
    await expect(card).toContainText('Michelin Primacy 4+')
    await card.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2091-recorded-data-en-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })

  test('WHEN a set has a measurement THEN no recorded-data block is shown (EN 1280)', async ({ page }, testInfo) => {
    await page.addInitScript(([key]) => window.localStorage.setItem(key, 'en'), [UI_LANGUAGE_STORAGE_KEY])
    await page.setViewportSize({ width: 1280, height: 900 })
    const card = await openDetail(page, { ...importedSet, latestMeasurement: measurement } as typeof importedSet)
    await expect(page.getByRole('heading', { name: enWorkshop.tyreReport.title })).toBeVisible()
    await expect(card).toHaveCount(0)
    await testInfo.attach('aut-2091-with-measurement-no-duplicate-en-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
