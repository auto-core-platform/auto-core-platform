import { test, expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test';
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { e2eActiveScopeContextDigest, mockScopeContextHandshake } from './utils/scope-context-handshake'
import {
  createMockListResponse,
  createMockCustomerDetailResponse,
  createMockWorkshopOrder,
} from './utils/mock-factories'
import { DE_COMMON } from './helpers/de-common'
import { collectFlowErrors, trackFlowErrors } from './helpers/flow-errors'
import { DE_INVENTORY } from './helpers/de-inventory'
import { DE_STATUS } from './helpers/de-enums'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'
import { measurement } from '../src/features/tyre-report/tyre-report.test-fixtures'
import type { TyreSet } from '../src/api/tyre-storage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) =>
    route.fulfill({ json: { storageFeeCurrentPeriod: null } }),
  )
  await new AutoCorePage(page, 'Reifenlager').navigate(`/workshop/tyre-storage/${tyreSet.id}`)
  await expect(page.getByRole('heading', { name: tyreSet.label, exact: true })).toBeVisible()
  return page.locator('.tyre-set-print-tag')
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

/** AUT-2463: a returned set, one rack, a slow occupancy lookup (R-01 is taken when `occupied`) and a counted check-in. */
async function mockBinCheckIn(page: Page, { occupied }: { occupied: boolean }) {
  const checkIns: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
    if (route.request().method() !== 'GET') { await route.continue(); return }
    const stored = checkIns.length > 0
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(stored ? mockTyreSet : { ...mockTyreSet, status: 'RETURNED', locationId: null }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }]) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/bin-occupancy'), async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 2500))
    const occupants = occupied ? [{ id: 'set-4', number: 'TS-000004', customerName: 'Max Mustermann' }] : []
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ occupants, suggestedBinLabel: 'R-02' }) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-in'), async (route) => {
    checkIns.push(route.request().postDataJSON())
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockTyreSet) })
  })
  return checkIns
}

/** Opens Re-Einlagern, fills treads and rack, then types the bin so its occupancy check starts. */
async function openReEinlagernWithBin(page: Page, bin: string): Promise<Locator> {
  await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
  await waitForDeNamespace(page, 'inventory')
  await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
  const dialog = page.getByRole('dialog', { name: EINLAGERN.titleExisting })
  await fillEinlagernTreads(page)
  await einlagernStep(page, 'storage').click()
  await page.getByRole('combobox', { name: EINLAGERN.rack }).click()
  await page.getByRole('option', { name: /RACK-A/ }).click()
  await dialog.getByLabel(EINLAGERN.bin, { exact: true }).fill(bin)
  return dialog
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

  test('WHEN a search finds nothing here THEN the match at the other site is named on a phone (AUT-4189)', async ({ page }, testInfo) => {
    const errors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const hit = { id: 'set-wien', label: 'Winterreifen Octavia', siteName: 'Wien', status: 'IN_STORAGE', locationCode: 'RL-A', binLabel: '02' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/elsewhere'), (route) =>
      route.fulfill({ json: { activeSiteName: 'Graz', total: 1, data: [hit] } }),
    )

    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await page.getByPlaceholder(DE_INVENTORY.tyreStorage.list.filters.searchPlateVin).fill('Gruber')
    const hint = page.getByTestId('tyre-sets-elsewhere')
    await expect(hint).toContainText('1 Satz in Wien: Winterreifen Octavia, RL-A · 02')
    await expectNoPageScroll(page)
    await testInfo.attach('tyre-search-other-site-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('due view keeps plate, customer and Regal apart on a tablet (AUT-4173)', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const errors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    const corePage = new AutoCorePage(page, 'Reifenlager')
    const customerName = 'Maximiliane Oberhauser-Steinberger'
    const row = {
      ...mockTyreSet,
      id: 'set-tablet',
      label: 'Winterräder 17 Zoll',
      vehiclePlate: 'W-10037T',
      locationCode: 'RL-A',
      binLabel: 'M-403',
      customerName,
      customerEmail: 'maximiliane.oberhauser-steinberger@example.test',
      nextWorkshopOrder: { id: 'order-tablet', orderNumber: 'WO-2026-0074', scheduledStartAt: '2026-12-01T08:00:00.000Z' },
      latestMeasurement: { worstStatus: 'URGENT' },
    }
    await page.clock.setFixedTime(new Date('2026-11-30T09:00:00.000Z'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
    await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ json: { data: [row] } }),
    )

    const layouts = [
      { shot: 'tablet-de-768', width: 768, height: 1024, collapsed: true, oneRow: false },
      { shot: 'tablet-de-1024', width: 1024, height: 768, collapsed: false, oneRow: false },
      { shot: 'tablet-rail-de-1024', width: 1024, height: 768, collapsed: true, oneRow: false },
      { shot: 'one-row-de-1440', width: 1440, height: 900, collapsed: false, oneRow: true },
    ]
    for (const { shot, width, height, collapsed, oneRow } of layouts) {
      // Init scripts run in the order added, so the latest sidebar choice wins.
      await page.addInitScript((value) => window.localStorage.setItem('acp:sidebar-collapsed', value), String(collapsed))
      await page.setViewportSize({ width, height })
      await corePage.navigate('/workshop/tyre-storage?view=due')
      const item = page.getByRole('listitem').filter({ hasText: customerName })
      const plate = item.getByRole('link', { name: 'W-10037T' })
      const customer = item.getByText(customerName)
      const place = item.getByText('RL-A · M-403')
      await expect(place).toBeVisible()
      await waitForRouteFade(page)
      const [plateBox, customerBox, placeBox, phoneBox] = await Promise.all(
        [plate, customer, place, item.getByRole('link', { name: '+43123456789' })].map(async (target) => {
          const box = await target.boundingBox()
          expect(box).not.toBeNull()
          return box!
        }),
      )
      // Name block left of the Regal; the phone is below it on two lines, beside it on one row.
      expect(plateBox.x + plateBox.width).toBeLessThanOrEqual(placeBox.x)
      expect(customerBox.x + customerBox.width).toBeLessThanOrEqual(placeBox.x)
      expect(phoneBox.y >= customerBox.y + customerBox.height).toBe(!oneRow)
      if (oneRow) expect(phoneBox.x).toBeGreaterThanOrEqual(placeBox.x + placeBox.width)
      expect(plateBox.height).toBe(44)
      expect(await item.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      expect(await customer.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
      await testInfo.attach(`tyre-due-${shot}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    }
    expect(errors).toEqual([])
  })

  test.describe('season-swap reminder from the due view (AUT-2100)', () => {
    const reminder = DE_INVENTORY.tyreStorage.list.due.reminder

    async function openDueView(
      page: Page,
      reminded: ReadonlySet<string> = new Set(),
      extraRows: Array<Record<string, unknown>> = [],
    ) {
      const dueRow = (id: string, plate: string, email: string | null) => ({
        ...mockTyreSet,
        id,
        label: `Winterräder ${plate}`,
        vehiclePlate: plate,
        customerName: `Kunde ${plate}`,
        customerEmail: email,
        plannedSwapOn: '2026-12-05',
        nextWorkshopOrder: null,
        swapRemindedAt: reminded.has(id) ? '2026-12-11T09:00:00.000Z' : null,
      })
      await page.clock.setFixedTime(new Date('2026-12-11T09:00:00.000Z'))
      for (const path of ['/api/inventory/locations', '/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
      }
      await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
      await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
        route.fulfill({
          json: {
            data: [
              dueRow('set-a', 'W-1A', 'a@example.test'),
              dueRow('set-b', 'W-2B', 'b@example.test'),
              dueRow('set-c', 'W-3C', null),
              ...extraRows.map((extra) => ({ ...dueRow(String(extra.id), String(extra.vehiclePlate), null), ...extra })),
            ],
          },
        }),
      )
      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage?action=tyreSet.showDue')
    }

    for (const [width, height] of [[1280, 900], [375, 812]] as const) {
      test(`previews, skips customers without consent and marks the sent sets at ${width}px`, async ({ page }, testInfo) => {
        test.setTimeout(90_000)
        const errors = collectFlowErrors(page)
        await page.setViewportSize({ width, height })
        const reminded = new Set<string>()
        let sentIds: string[] = []
        await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap/reminders/preview'), (route) =>
          route.fulfill({
            json: {
              sendableIds: ['set-a'],
              mailCount: 1,
              skipped: [{ tyreSetId: 'set-b', reason: 'NO_CONSENT' }],
              sample: {
                subject: 'Erinnerung: Reifenwechsel für Winterräder W-1A',
                text: 'Sehr geehrte Damen und Herren,\n\nBuchen Sie Ihren Termin für den Reifenwechsel online: https://app.example.test/book/shop-ab12?type=t1',
              },
            },
          }),
        )
        await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap/reminders'), async (route) => {
          sentIds = (route.request().postDataJSON() as { tyreSetIds: string[] }).tyreSetIds
          reminded.add('set-a')
          await route.fulfill({
            json: { sentIds: ['set-a'], sentCount: 1, skipped: [{ tyreSetId: 'set-b', reason: 'NO_CONSENT' }] },
          })
        })
        await openDueView(page, reminded)

        await page.getByRole('checkbox', { name: reminder.selectRow.replace('{{label}}', 'W-1A') }).click()
        await page.getByRole('checkbox', { name: reminder.selectRow.replace('{{label}}', 'W-2B') }).click()
        await expect(page.getByText('2 ausgewählt')).toBeVisible()
        const sendButton = page.getByRole('button', { name: reminder.send })
        const rowTarget = page.getByRole('checkbox', { name: reminder.selectRow.replace('{{label}}', 'W-1A') }).locator('xpath=..')
        expect((await sendButton.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        expect((await rowTarget.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        expect((await rowTarget.boundingBox())?.width).toBeGreaterThanOrEqual(44)
        await sendButton.click()

        const dialog = page.getByRole('dialog')
        await expect(dialog.getByText('1 Kunde wird benachrichtigt.')).toBeVisible()
        await expect(dialog.getByText(reminder.reasons.NO_CONSENT)).toBeVisible()
        await expect(dialog.getByText(/Buchen Sie Ihren Termin/)).toBeVisible()
        await testInfo.attach(`tyre-reminder-preview-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await dialog.getByRole('button', { name: reminder.confirm.replace('{{count}}', '1') }).click()
        await expect(dialog.getByText('1 Erinnerung versendet.')).toBeVisible()
        expect(sentIds).toEqual(['set-a'])
        await dialog.getByRole('button', { name: reminder.close }).click()

        const sentRow = page.getByRole('listitem').filter({ hasText: 'W-1A' })
        await expect(sentRow.getByText(/Erinnert am \d{2}\.\d{2}\.\d{4}/)).toBeVisible()
        await expect(page.getByRole('listitem').filter({ hasText: 'W-2B' }).getByText(/Erinnert am/)).toHaveCount(0)
        await expectNoPageScroll(page)
        await testInfo.attach(`tyre-reminder-sent-marked-de-${width}`, {
          body: await page.screenshot({ fullPage: true }),
          contentType: 'image/png',
        })
        expect(errors).toEqual([])
      })
    }

    for (const [width, height] of [[1280, 900], [375, 812]] as const) {
      test(`AUT-4170: skips booked, blocked and reminded customers and counts one mail per customer at ${width}px`, async ({ page }, testInfo) => {
        test.setTimeout(90_000)
        const errors = collectFlowErrors(page)
        await page.setViewportSize({ width, height })
        const skipped = [
          { tyreSetId: 'set-c', reason: 'HAS_APPOINTMENT', date: '2026-12-14T08:00:00.000Z' },
          { tyreSetId: 'set-d', reason: 'CUSTOMER_BLOCKED' },
          { tyreSetId: 'set-e', reason: 'RECENTLY_REMINDED', date: '2026-12-09T08:00:00.000Z' },
        ]
        let sentIds: string[] = []
        await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap/reminders/preview'), (route) =>
          route.fulfill({
            json: {
              sendableIds: ['set-a', 'set-b'],
              mailCount: 1,
              skipped,
              sample: {
                subject: 'Erinnerung: Reifenwechsel für 2 Reifensätze',
                text: '- Winterräder W-1A (Kennzeichen W-1A)\n- Winterräder W-2B (Kennzeichen W-2B)',
              },
            },
          }),
        )
        await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap/reminders'), async (route) => {
          sentIds = (route.request().postDataJSON() as { tyreSetIds: string[] }).tyreSetIds
          await route.fulfill({ json: { sentIds: ['set-a', 'set-b'], sentCount: 1, skipped: [] } })
        })
        await openDueView(page, new Set(['set-e']), [
          {
            id: 'set-d',
            vehiclePlate: 'W-4D',
          },
          { id: 'set-e', vehiclePlate: 'W-5E', swapRemindedAt: '2026-12-09T08:00:00.000Z' },
        ])
        await expect(page.getByRole('listitem').filter({ hasText: 'W-5E' }).getByText('Erinnert am 09.12.2026')).toBeVisible()

        await page.getByRole('checkbox', { name: reminder.selectAll }).click()
        await page.getByRole('button', { name: reminder.send }).click()

        const dialog = page.getByRole('dialog')
        await expect(dialog.getByText('1 Kunde wird benachrichtigt.')).toBeVisible()
        await expect(dialog.getByText(reminder.reasons.HAS_APPOINTMENT.replace('{{date}}', '14.12.2026'))).toBeVisible()
        await expect(dialog.getByText(reminder.reasons.CUSTOMER_BLOCKED)).toBeVisible()
        await expect(dialog.getByText(reminder.reasons.RECENTLY_REMINDED.replace('{{date}}', '09.12.2026'))).toBeVisible()
        await expect(dialog.getByText('Winterräder W-2B (Kennzeichen W-2B)')).toBeVisible()
        await expectNoPageScroll(page)
        await testInfo.attach(`tyre-reminder-skip-reasons-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })

        await dialog.getByRole('button', { name: reminder.confirm.replace('{{count}}', '1') }).click()
        await expect(dialog.getByText('1 Erinnerung versendet.')).toBeVisible()
        expect(sentIds).toEqual(['set-a', 'set-b'])
        await testInfo.attach(`tyre-reminder-one-mail-result-de-${width}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        expect(errors).toEqual([])
      })
    }

    test('shows the preview error and keeps sending disabled', async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap/reminders/preview'), (route) =>
        route.fulfill({ status: 500, json: { message: 'boom' } }),
      )
      await openDueView(page)

      await page.getByRole('checkbox', { name: reminder.selectRow.replace('{{label}}', 'W-1A') }).click()
      await page.getByRole('button', { name: reminder.send }).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText(reminder.previewError)).toBeVisible()
      await expect(dialog.getByRole('button', { name: reminder.confirm.replace('{{count}}', '0') })).toBeDisabled()
      await testInfo.attach('tyre-reminder-preview-error-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('lists every customer as skipped when none has consent or an address', async ({ page }, testInfo) => {
      await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap/reminders/preview'), (route) =>
        route.fulfill({
          json: {
            sendableIds: [],
            mailCount: 0,
            skipped: [
              { tyreSetId: 'set-c', reason: 'NO_EMAIL' },
              { tyreSetId: 'set-b', reason: 'NO_CONSENT' },
              { tyreSetId: 'set-a', reason: 'NO_CONSENT' },
            ],
            sample: null,
          },
        }),
      )
      await openDueView(page)

      await page.getByRole('checkbox', { name: reminder.selectAll }).click()
      await page.getByRole('button', { name: reminder.send }).click()

      const dialog = page.getByRole('dialog')
      await expect(dialog.getByText('0 Kunden werden benachrichtigt.')).toBeVisible()
      await expect(dialog.getByText(reminder.reasons.NO_EMAIL)).toBeVisible()
      await expect(dialog.getByText(reminder.reasons.NO_CONSENT)).toHaveCount(2)
      await expect(dialog.getByRole('button', { name: reminder.confirm.replace('{{count}}', '0') })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(reminder.nobody)
      await testInfo.attach('tyre-reminder-nobody-to-notify-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })

  test('AUT-2311: WHEN the km in the Einlagern dialog has a decimal separator THEN a field error blocks the save, and "45.300" sends odometer 45300', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    const flowErrors = trackFlowErrors(page)
    const bodies: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() !== 'GET') { await route.continue(); return }
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...mockTyreSet, status: 'RETURNED', locationId: null }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }]) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-in'), async (route) => {
      bodies.push(route.request().postDataJSON())
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(mockTyreSet) })
    })
    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
    const dialog = page.getByRole('dialog', { name: EINLAGERN.titleExisting })
    await fillEinlagernTreads(page)
    await einlagernStep(page, 'storage').click()
    await page.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await page.getByRole('option', { name: /RACK-A/ }).click()
    const odometer = page.locator('#einlagern-odometer')
    for (const bad of ['45.3', '1.234,5', 'abc']) {
      await odometer.fill(bad)
      await expect(odometer).toHaveValue(bad)
      await expect(odometer).toHaveAttribute('aria-invalid', 'true')
    }
    await odometer.fill('45.3')
    await expect(dialog.getByText(DE_INVENTORY.tyreStorage.actionDialog.odometerInvalid)).toBeVisible()
    // AUT-2480: the invalid km keeps the save disabled and the reason stays visible under the button.
    await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toBeVisible()
    expect(bodies).toHaveLength(0)
    await testInfo.attach('aut-2311-einlagern-odometer-invalid-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await odometer.fill('45.300')
    await odometer.blur()
    await expect(odometer).toHaveValue('45.300')
    await expect(odometer).toHaveAttribute('aria-invalid', 'false')
    await testInfo.attach('aut-2311-einlagern-odometer-valid-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ odometer: 45300 })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
  })

  for (const viewport of [{ width: 375, height: 812 }, { width: 1280, height: 800 }]) {
    test(`AUT-2463: WHEN the bin check is still running THEN the reason shows under Einlagern, and the set is stored once when the bin is free (${viewport.width})`, async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page)
      await page.setViewportSize(viewport)
      const checkIns = await mockBinCheckIn(page, { occupied: false })
      const dialog = await openReEinlagernWithBin(page, 'R-05')
      const submit = dialog.getByRole('button', { name: EINLAGERN.submit })
      await expect(submit).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(EINLAGERN.reason.binPending)
      await testInfo.attach(`aut-2463-einlagern-bin-check-pending-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await expect(submit).toBeEnabled({ timeout: 10_000 })
      await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
      await testInfo.attach(`aut-2463-einlagern-bin-free-ready-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await submit.dblclick()
      await expect(page.locator('[data-sonner-toast]').filter({ hasText: EINLAGERN.success })).toBeVisible()
      await expect(dialog).toBeHidden()
      await expect(page.getByText(DE_STATUS.IN_STORAGE).first()).toBeVisible()
      expect(checkIns).toHaveLength(1)
      await testInfo.attach(`aut-2463-einlagern-stored-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(flowErrors.consoleErrors).toEqual([])
    })

    test(`AUT-2463: WHEN the bin turns out occupied THEN the reason asks to confirm and nothing is stored (${viewport.width})`, async ({ page }, testInfo) => {
      const flowErrors = trackFlowErrors(page)
      await page.setViewportSize(viewport)
      const checkIns = await mockBinCheckIn(page, { occupied: true })
      const dialog = await openReEinlagernWithBin(page, 'R-01')
      await expect(dialog.getByRole('checkbox', { name: DE_INVENTORY.tyreStorage.binOccupancy.confirm })).toBeVisible({ timeout: 10_000 })
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(EINLAGERN.reason.binOccupied)
      await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeDisabled()
      expect(checkIns).toHaveLength(0)
      await testInfo.attach(`aut-2463-einlagern-bin-occupied-reason-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(flowErrors.consoleErrors).toEqual([])
    })
  }

  test('AUT-4164: WHEN a known set is stored again THEN its last rim type is preselected', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const checkIns = await mockBinCheckIn(page, { occupied: false })
    // Endpoints the shared mock leaves open would show up as flow errors.
    for (const [path, body] of [['/api/me/sites', []], ['/api/saved-views', []], ['/api/tyre-sets/settings', {}], ['/api/tyre-sets/by-vehicle/veh-1', { data: [] }]] as const) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
    }
    const dialog = await openReEinlagernWithBin(page, 'R-07')
    const rim = dialog.getByRole('group', { name: DE_INVENTORY.tyreStorage.detail.recorded.rim })
    await expect(rim.getByRole('radio', { name: DE_INVENTORY.tyreStorage.detail.rimType.ALLOY })).toBeChecked()
    await rim.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-4164-reeinlagern-known-rim-preselected-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(dialog).toBeHidden()
    // Nothing was picked, so the API keeps the stored value.
    expect(checkIns).toHaveLength(1)
    expect(checkIns[0]).not.toHaveProperty('rimType')
    expect(flowErrors).toEqual([])
  })

  test('AUT-4181: WHEN a set with a staggered fitment and a summer wheel is stored again THEN both axles show and the dialog asks before saving', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    const checkIns = await mockBinCheckIn(page, { occupied: false })
    for (const [path, body] of [['/api/me/sites', []], ['/api/saved-views', []], ['/api/tyre-sets/settings', {}], ['/api/tyre-sets/by-vehicle/veh-1', { data: [] }], ['/api/tyre-sets/tyre-set-1/tyre-measurements/media', []]] as const) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: body }))
    }
    const staggered = {
      ...mockTyreSet,
      status: 'RETURNED',
      locationId: null,
      brand: 'Conti · Michelin',
      dimension: '205/55 R16 · 225/50 R17',
      latestMeasurement: {
        ...measurement,
        wheels: measurement.wheels.map((wheel) => ({ ...wheel, season: wheel.position === 'RL' ? 'SUMMER' : 'WINTER' })),
      },
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), (route) => route.fulfill({ json: staggered }))

    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByTestId('tyre-set-axle-spec')).toHaveText('VA Conti 205/55 R16 · HA Michelin 225/50 R17')
    await expect(page.getByTestId('tyre-set-season-mismatch')).toBeVisible()
    await expectNoPageScroll(page)

    const dialog = await openReEinlagernWithBin(page, 'R-07')
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    const question = page.getByRole('alertdialog', { name: deWorkshop.tyreReport.seasonMismatch.title })
    await expect(question).toBeVisible()
    expect(checkIns).toHaveLength(0)
    await testInfo.attach('aut-4181-season-mismatch-question-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await question.getByRole('button', { name: deWorkshop.tyreReport.seasonMismatch.keep }).click()
    await expect.poll(() => checkIns.length).toBe(1)
    expect(checkIns[0]).toMatchObject({ confirmSeasonMismatch: true })
    expect(flowErrors).toEqual([])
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
    await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(EINLAGERN.reason.storage)
    await page.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await page.getByRole('option', { name: /RACK-A/ }).click()
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(dialog).toBeHidden()
    await expect(page.getByText(DE_STATUS.IN_STORAGE).first()).toBeVisible()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await testInfo.attach('aut-1130-re-einlagern-state-changed-stored-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the API refuses a check-in with TYRE_SET_LOCATION_REQUIRED THEN the German text shows, never HTTP_422 or English (AUT-2477)', async ({ page }, testInfo) => {
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...mockTyreSet, status: 'RETURNED', locationId: null }) })
        return
      }
      await route.continue()
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify([{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }]),
      }),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-in'), (route) =>
      route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({ statusCode: 422, code: 'TYRE_SET_LOCATION_REQUIRED', message: 'TYRE_SET_LOCATION_REQUIRED' }),
      }),
    )
    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
    const dialog = page.getByRole('dialog', { name: EINLAGERN.titleExisting })
    await fillEinlagernTreads(page)
    await page.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await page.getByRole('option', { name: /RACK-A/ }).click()
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(page.getByText('Bitte ein Lagerfach wählen.').first()).toBeVisible()
    await expect(page.getByText(/locationId is required|HTTP_422/)).toHaveCount(0)
    await testInfo.attach('aut-2477-tyre-checkin-location-required-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN TS-000002 is opened THEN customer, plate, phone and order are links and the customer link opens the customer (AUT-2101)', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const flowErrors = trackFlowErrors(page)
    const gruber = createMockCustomerDetailResponse({ id: 'cust-1', first_name: 'Markus', last_name: 'Gruber' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers/cust-1'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(gruber) }),
    )
    const corePage = new AutoCorePage(page, 'Reifenlager')
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() !== 'GET') {
        await route.continue()
        return
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...mockTyreSet,
          number: 'TS-000002',
          customerName: 'Markus Gruber',
          vehiclePlate: 'G-482UA',
          events: [{ id: 'ev-wo', eventType: 'CHECK_OUT', occurredAt: '2026-01-02T10:00:00Z', workshopOrderId: 'wo-1', note: null }],
        }),
      })
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    const customerLink = page.getByRole('link', { name: 'Markus Gruber' })
    await expect(customerLink).toHaveAttribute('href', '/customers/cust-1', { timeout: 20_000 })
    await expect(page.getByRole('link', { name: 'G-482UA' })).toHaveAttribute('href', '/vehicles/veh-1')
    await expect(page.getByRole('link', { name: mockTyreSet.customerPhone })).toHaveAttribute('href', `tel:${mockTyreSet.customerPhone}`)
    await expect(page.getByRole('link', { name: DE_INVENTORY.tyreStorage.detail.openOrder })).toHaveAttribute('href', '/workshop/orders/wo-1')
    expect((await customerLink.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('tyre-set-detail-linked-records-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    await customerLink.click()
    await expect(page).toHaveURL(/\/customers\/cust-1$/)
    await expect(page.getByRole('heading', { name: 'Markus Gruber' }).first()).toBeVisible({ timeout: 20_000 })
    await waitForRouteFade(page)
    await testInfo.attach('tyre-set-detail-customer-opened-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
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
    // AUT-4159: a stored set asks for the current fee season.
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) =>
      route.fulfill({ json: { storageFeeCurrentPeriod: null } }))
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

  test('WHEN Auslagern opens with an order of today THEN the odometer is prefilled from that order and stays editable (AUT-2098)', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const corePage = new AutoCorePage(page, 'Reifenlager')
    const flowErrors = trackFlowErrors(page)
    const bodies: unknown[] = []
    const order = { id: 'order-2098', order_number: 'WO-2026-0002', status: 'INTAKE', odometer: 112400, vehicle_id: 'veh-1', scheduledStartAt: new Date().toISOString(), createdAt: new Date().toISOString() }
    const otherOrder = { id: 'order-2098-b', order_number: 'WO-2026-0003', status: 'INTAKE', odometer: 98000, vehicle_id: 'veh-1', scheduledStartAt: '2026-01-10T08:00:00.000Z', createdAt: '2026-01-01T08:00:00.000Z' }
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/bays']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
      route.fulfill({ json: createMockListResponse([order, otherOrder]) }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1'), async (route) => {
      if (route.request().method() !== 'GET') { await route.continue(); return }
      await route.fulfill({ json: mockTyreSet })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/tyre-set-1/check-out'), async (route) => {
      bodies.push(route.request().postDataJSON())
      await route.fulfill({ json: mockTyreSet })
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await corePage.navigate('/workshop/tyre-storage/tyre-set-1')
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: DE_INVENTORY.actions.checkOut }).click()
    const odometer = page.getByLabel(DE_INVENTORY.tyreStorage.actionDialog.odometer)
    await expect(page.getByRole('combobox', { name: DE_INVENTORY.tyreStorage.actionDialog.workshopOrderId })).toContainText('WO-2026-0002')
    await expect(odometer).toHaveValue('112.400')
    await testInfo.attach('aut-2098-auslagern-odometer-prefilled-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await page.getByRole('combobox', { name: DE_INVENTORY.tyreStorage.actionDialog.workshopOrderId }).click()
    await page.getByRole('option', { name: /WO-2026-0003/ }).click()
    await expect(odometer).toHaveValue('98.000')
    await testInfo.attach('aut-2098-auslagern-odometer-order-changed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await odometer.fill('112500')
    await page.getByRole('dialog').getByRole('button', { name: DE_INVENTORY.actions.confirm }).click()
    await expect.poll(() => bodies.length).toBe(1)
    expect(bodies[0]).toMatchObject({ odometer: 112500, workshopOrderId: 'order-2098-b' })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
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

  async function mockTyreSetOrderPickerRoutes(page: import('@playwright/test').Page) {
    const order = {
      ...createMockWorkshopOrder({ id: 'wo-aut1127', order_number: 'WO-2026-0074', status: 'SCHEDULED' }),
      bay_id: 'bay-1',
      odometer: 112400,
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
    const orderCombobox = page.getByRole('combobox', { name: EINLAGERN.order })
    const option = page.getByRole('option', { name: /WO-2026-0074/ })

    await test.step("Einlagern preselects today's order (1280)", async () => {
      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/tyre-set-1')
      await waitForDeNamespace(page, 'inventory')
      await expect(page.getByRole('heading', { name: "Winter 18\"" })).toBeVisible({
        timeout: 15_000,
      })

      await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
      await expect(orderCombobox).toBeVisible()
      await expect(orderCombobox).toContainText('WO-2026-0074')
      await expect(orderCombobox).toContainText('02.12.2026')
      await testInfo.attach('aut-1127-order-picker-preselected-de-1280', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    // AUT-1127 scenario 5: WorkshopOrderPicker shows order number + appointment date and >= 44px touch targets at 375px.
    await test.step('order picker options show order number and appointment date, >= 44px at 375', async () => {
      await orderCombobox.click()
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

      await page.keyboard.press('Escape')
      await expect(option).toBeHidden()
      await page.keyboard.press('Escape')
      await expect(orderCombobox).toBeHidden()
    })

    await test.step("Einlagern preselects today's order again at 375", async () => {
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
      // AUT-2098: the km field follows the preselected order.
      const odometer = page.locator('#einlagern-odometer')
      await odometer.scrollIntoViewIfNeeded()
      await expect(odometer).toHaveValue('112400')
      await testInfo.attach('aut-2098-einlagern-odometer-prefilled-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })

  // AUT-2109: one label per wheel with axle position and dimension.
  for (const qr of [false, true]) {
    test(`WHEN print media is emulated for a four-wheel set${qr ? ' with QR-Scan' : ''} THEN four labels show VL/VR/HL/HR and the dimension on each without console or network errors`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.addInitScript((value) => {
        window.localStorage.setItem('e2e-tyre-qr-scan-enabled', String(value))
      }, qr)
      for (const path of ['/api/saved-views', '/api/tyre-sets/tyre-set-1/tyre-measurements/media']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
      }
      const tag = await openTyreSetForPrint(page, { ...mockTyreSet, latestMeasurement: measurement })
      await page.emulateMedia({ media: 'print' })
      await expect(tag).toBeVisible()

      const labels = tag.locator('.tyre-set-print-label')
      await expect(labels).toHaveCount(4)
      await expect(labels.getByTestId('tyre-label-wheel')).toHaveText(['VL', 'VR', 'HL', 'HR'])
      for (const label of await labels.all()) {
        await expect(label).toContainText('225/45 R18')
        await expect(label).toContainText('Nr.: TS-')
      }
      await expect(labels.getByTestId('tyre-label-code')).toHaveCount(qr ? 4 : 0)
      expect(errors).toEqual([])
      const screenshot = await page.screenshot({ fullPage: true })
      if (qr) {
        await testInfo.attach('aut-2109-print-four-labels-qr-de-1280', { body: screenshot, contentType: 'image/png' })
      } else {
        await testInfo.attach('aut-2109-print-four-labels-de-1280', { body: screenshot, contentType: 'image/png' })
      }
    })
  }

  // AUT-4165: the printed PDF has one 105 x 148 mm page per wheel, without the offset of the app shell.
  for (const device of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: 'tablet', width: 768, height: 1024 },
  ]) {
    test(`WHEN a four-wheel set with long names and QR is printed on ${device.name} THEN the PDF has four A6 pages and the label starts top left`, async ({ page }, testInfo) => {
      const errors = collectFlowErrors(page)
      await page.addInitScript(() => window.localStorage.setItem('e2e-tyre-qr-scan-enabled', 'true'))
      for (const path of ['/api/saved-views', '/api/tyre-sets/tyre-set-1/tyre-measurements/media']) {
        await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
      }
      await page.setViewportSize({ width: device.width, height: device.height })
      const tag = await openTyreSetForPrint(page, {
        ...mockTyreSet,
        customerName: 'Autohaus Obermayr-Hinterleitner und Söhne Fuhrparkverwaltung Gesellschaft mbH & Co KG',
        label: 'Winterräder Alufelge 18 Zoll Doppelspeiche schwarz glänzend mit Reifendrucksensoren Zweitwagen',
        latestMeasurement: measurement,
      })
      await page.emulateMedia({ media: 'print' })
      await expect(tag).toBeVisible()
      await expect(tag.getByTestId('tyre-label-code')).toHaveCount(4)

      const labels = tag.locator('.tyre-set-print-label')
      const first = await labels.first().boundingBox()
      expect([first!.x, first!.y]).toEqual([0, 0])
      // Nothing is cut off: every label holds its content down to the code below the QR.
      expect(await labels.evaluateAll((all) => all.map((label) => label.scrollHeight - label.clientHeight))).toEqual([0, 0, 0, 0])

      const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
      expect(pdf.match(/\/Type\s*\/Page[^s]/g)).toHaveLength(4)
      const boxes = [...pdf.matchAll(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/g)]
      expect(boxes.length).toBeGreaterThan(0)
      for (const [, width, height] of boxes) {
        expect(Math.abs(Number(width) - 298)).toBeLessThanOrEqual(1)
        expect(Math.abs(Number(height) - 420)).toBeLessThanOrEqual(1)
      }
      expect(errors).toEqual([])
      await testInfo.attach(`aut-4165-print-a6-${device.name}-de-${device.width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })
  }

  // AUT-1121 scenario 4: print media shows only the A6 label; @page removes the browser margins.
  test('WHEN print media is emulated THEN only the tyre label is visible and an @page rule sets 105 x 148 mm without margins', async ({ page }, testInfo) => {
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
    expect(printRules.declared).toContain('size: 105mm 148mm')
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

  test('WHEN a customer name is typed into the list search THEN the API gets it as search and the match is listed', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    )
    const gruber = { ...mockTyreSet, customerName: 'Markus Gruber', label: 'Octavia Winter' }
    const requests = await mockCursorList(page, {
      path: '/api/tyre-sets',
      rows: [gruber, { ...mockTyreSet, id: 'tyre-set-2', number: 'TS-000043', customerName: 'Anna Berger' }],
      filterRows: (rows, params) =>
        rows.filter((row) => (row as typeof gruber).customerName.includes(params.get('search') ?? '')),
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/bays']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('response', (response) => { if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`) })

    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    const search = page.getByPlaceholder(DE_INVENTORY.tyreStorage.list.filters.searchPlateVin)
    expect(await placeholderFits(search), 'search placeholder fits at 375px').toBe(true)
    await search.fill('Gruber')
    await expect(page).toHaveURL(/plate=Gruber/)
    await expect(page.getByText('Markus Gruber').first()).toBeVisible()
    await expect(page.getByText('Anna Berger')).toHaveCount(0)
    expect(requests.list.some((url) => url.searchParams.get('search') === 'Gruber')).toBe(true)
    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(failedResponses).toEqual([])
    await waitForRouteFade(page)
    await testInfo.attach('aut-2094-list-search-customer-375-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN the list search matches nothing THEN the empty state shows', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    )
    const requests = await mockCursorList(page, { path: '/api/tyre-sets', rows: [] })
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/bays']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill({ json: [] }))
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/elsewhere'), (route) =>
      route.fulfill({ json: { activeSiteName: 'Graz', total: 0, data: [] } }),
    )
    const consoleErrors: string[] = []
    const pageErrors: string[] = []
    const failedResponses: string[] = []
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()) })
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('response', (response) => { if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`) })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.setViewportSize({ width: 375, height: 812 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage?plate=Nobody')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText(/Keine/).first()).toBeVisible()
    expect(requests.list.some((url) => url.searchParams.get('search') === 'Nobody')).toBe(true)
    expect(consoleErrors).toEqual([])
    expect(pageErrors).toEqual([])
    expect(failedResponses).toEqual([])
    await waitForRouteFade(page)
    await testInfo.attach('aut-2094-list-search-empty-375-de', {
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
})

test.describe('AUT-2093: Reifenlager single search field', () => {
  test('WHEN G-482UA is searched THEN only the plate/VIN field exists, search=G-482UA is requested, one row shows, and reload keeps it', async ({ page }, testInfo) => {
    test.setTimeout(90_000)
    const flowErrors = trackFlowErrors(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([]) }),
    )
    const rows = [
      { ...mockTyreSet, id: 'set-g', number: 'TS-000002', label: 'Winterräder G-482UA', vehiclePlate: 'G-482UA' },
      { ...mockTyreSet, id: 'set-w', number: 'TS-000003', label: 'Sommerräder W-77', vehiclePlate: 'W-77' },
    ]
    const requests = await mockCursorList(page, {
      path: '/api/tyre-sets',
      rows,
      filterRows: (all, params) => {
        const search = params.get('search')
        return search ? all.filter((row) => row.vehiclePlate.includes(search)) : all
      },
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) }),
    )
    await page.setViewportSize({ width: 1280, height: 800 })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText('Sommerräder W-77').first()).toBeVisible()

    const plate = page.getByPlaceholder(DE_INVENTORY.tyreStorage.list.filters.searchPlateVin)
    await plate.fill('G-482UA')
    await expect(page.getByText('Sommerräder W-77')).toHaveCount(0)
    await expect(page.getByText('Winterräder G-482UA').first()).toBeVisible()
    expect(requests.list.some((url) => url.searchParams.get('search') === 'G-482UA')).toBe(true)
    await expect(page.getByPlaceholder(DE_COMMON.dataTable.filterPlaceholder)).toHaveCount(0)

    await page.reload()
    await waitForDeNamespace(page, 'inventory')
    await expect(page).toHaveURL(/plate=G-482UA/)
    await expect(plate).toHaveValue('G-482UA')
    await expect(page.getByText('Winterräder G-482UA').first()).toBeVisible()
    await expect(page.getByText('Sommerräder W-77')).toHaveCount(0)
    expect(requests.list.at(-1)?.searchParams.get('search')).toBe('G-482UA')
    await expect(page.getByPlaceholder(DE_COMMON.dataTable.filterPlaceholder)).toHaveCount(0)
    await waitForRouteFade(page)
    await testInfo.attach('aut-2093-single-search-reload-1280-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(flowErrors.consoleErrors).toEqual([])
    expect(flowErrors.failedResponses).toEqual([])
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
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/bin-occupancy'), (route) => json(route, { occupants: [], suggestedBinLabel: 'R-01' }))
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
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => json(route, []))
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
      if (viewport.width === 1280) {
        await test.step('dialog fits 800px and the save button is visible (1280)', async () => {
          const box = await page.getByRole('dialog', { name: EINLAGERN.title }).boundingBox()
          expect(box!.height).toBeLessThanOrEqual(800)
          await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeInViewport({ ratio: 1 })
          await testInfo.attach('aut-1130-einlagern-dialog-height-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
        })
      }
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

  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    test(`AUT-4164: WHEN a new set is stored THEN no rim is preselected and one tap on Alufelge is sent with it (${viewport.width})`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      await page.setViewportSize(viewport)
      const { created } = await mockEinlagernRoutes(page)
      const dialog = await openFlowFromList(page)
      await pickCustomerAndSeason(page, dialog)
      await einlagernStep(page, 'measurement').click()
      await fillEinlagernTreads(page)
      await einlagernStep(page, 'storage').click()
      await dialog.getByRole('combobox', { name: EINLAGERN.rack }).click()
      await page.getByRole('option', { name: /QA1130R-R01/ }).click()

      const rim = dialog.getByRole('group', { name: DE_INVENTORY.tyreStorage.detail.recorded.rim })
      await expect(rim.getByRole('radio', { checked: true })).toHaveCount(0)
      const alloy = rim.getByText(DE_INVENTORY.tyreStorage.detail.rimType.ALLOY)
      await alloy.click()
      await expect(rim.getByRole('radio', { name: DE_INVENTORY.tyreStorage.detail.rimType.ALLOY })).toBeChecked()
      expect((await alloy.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
      await expectNoPageScroll(page)
      await rim.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-4164-einlagern-new-set-alloy-picked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
      await expect(page.getByText(EINLAGERN.success)).toBeVisible()
      expect(created[0].body).toMatchObject({ rimType: 'ALLOY' })
      expect(flowErrors).toEqual([])
    })
  }

  /** True when the label shows the CSS asterisk (the marker adds no DOM text, so the accessible name stays unchanged). */
  async function hasRequiredStar(label: Locator) {
    return label.evaluate((element) => getComputedStyle(element, '::after').content === '"*"')
  }

  for (const width of [1280, 375]) {
    test(`AUT-2480: WHEN the Reifensatz einlagern dialog opens THEN Saison, Bezeichnung, Regal and all four tread fields carry the star (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
      await mockEinlagernRoutes(page)
      const dialog = await openFlowFromList(page)
      expect(await hasRequiredStar(dialog.locator('label[for="einlagern-season"]'))).toBe(true)
      expect(await hasRequiredStar(dialog.locator('label[for="einlagern-label"]'))).toBe(true)
      await expect(dialog.getByLabel(EINLAGERN.season)).toHaveAttribute('aria-required', 'true')
      await expect(dialog.getByLabel(EINLAGERN.label)).toHaveAttribute('aria-required', 'true')
      if (width < 768) await einlagernStep(page, 'measurement').click()
      for (let wheel = 0; wheel < 4; wheel += 1) {
        expect(await hasRequiredStar(dialog.locator(`label[for="wheels.${wheel}.treadMiddleMm"]`))).toBe(true)
        await expect(dialog.locator(`[id="wheels.${wheel}.treadMiddleMm"]`)).toHaveAttribute('aria-required', 'true')
      }
      await testInfo.attach(`aut-2480-einlagern-required-tread-stars-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      if (width < 768) await einlagernStep(page, 'storage').click()
      expect(await hasRequiredStar(dialog.locator('label[for="einlagern-rack"]'))).toBe(true)
      await expect(dialog.getByRole('combobox', { name: EINLAGERN.rack })).toHaveAttribute('aria-required', 'true')
      await testInfo.attach(`aut-2480-einlagern-required-rack-star-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      if (width < 768) await einlagernStep(page, 'set').click()
      await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(EINLAGERN.reason.set)
      await testInfo.attach(`aut-2480-einlagern-required-set-stars-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`AUT-2480: WHEN a required field is missing THEN the concrete error stands at the field, never a list or the vague text (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 900 })
      await mockEinlagernRoutes(page)
      const dialog = await openFlowFromList(page)
      await pickCustomerAndSeason(page, dialog)
      await dialog.getByLabel(EINLAGERN.label).fill('')
      const labelError = dialog.locator('#einlagern-label-error')
      await expect(labelError).toHaveText(EINLAGERN.errors.label)
      await expect(dialog.getByLabel(EINLAGERN.label)).toHaveAttribute('aria-invalid', 'true')
      await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(EINLAGERN.reason.set)
      await expect(dialog.getByRole('list').filter({ hasText: EINLAGERN.errors.label })).toHaveCount(0)
      await testInfo.attach(`aut-2480-einlagern-label-error-at-field-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByLabel(EINLAGERN.label).fill('Winter W-1130R')
      if (width < 768) await einlagernStep(page, 'storage').click()
      await dialog.getByRole('combobox', { name: EINLAGERN.rack }).click()
      await page.getByRole('option', { name: /QA1130R-R01/ }).click()
      if (width < 768) await einlagernStep(page, 'measurement').click()
      await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
      const missing = deWorkshop.tyreReport.treadRequired
      await expect(dialog.getByText(missing, { exact: true })).toHaveCount(4)
      await expect(dialog.locator('[id="wheels.0.treadMiddleMm-error"]')).toHaveText(missing)
      await expect(dialog.getByText(deWorkshop.tyreReport.invalidField, { exact: true })).toHaveCount(0)
      await testInfo.attach(`aut-2480-einlagern-tread-missing-at-field-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.locator('[id="wheels.0.treadMiddleMm"]').fill('abc')
      await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
      await expect(dialog.locator('[id="wheels.0.treadMiddleMm-error"]')).toHaveText(deWorkshop.tyreReport.treadNotNumber)
      await expect(dialog.getByText(deWorkshop.tyreReport.invalidField, { exact: true })).toHaveCount(0)
      await testInfo.attach(`aut-2480-einlagern-tread-not-a-number-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  for (const width of [1280, 375]) {
    test(`AUT-2258: WHEN the new set dialog opens and the user types THEN Kunde has the focus and the text is not applied to Saison (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
      await mockEinlagernRoutes(page)
      const dialog = await openFlowFromList(page)
      const customer = dialog.getByRole('combobox', { name: new RegExp(EINLAGERN.customer) })
      await expect(customer).toBeFocused()
      await expect(dialog.getByLabel(EINLAGERN.season)).not.toBeFocused()
      await testInfo.attach(`aut-2258-einlagern-kunde-focused-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.type('Anna')
      await expect(page.getByPlaceholder('Kunden suchen…')).toHaveValue('Anna')
      await expect(dialog.getByLabel(EINLAGERN.season)).toHaveValue('')
      await testInfo.attach(`aut-2258-einlagern-kunde-typed-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await page.keyboard.press('Escape')
      await expect(dialog).toBeVisible()
      await expect(customer).toBeFocused()

      await page.keyboard.press('Tab')
      await expect(dialog.getByLabel(EINLAGERN.vehicle)).not.toBeFocused()
      await expect(dialog.getByLabel(EINLAGERN.season)).toBeFocused()
      await expect(dialog.getByRole('button', { name: /Schlie|Close/ })).not.toBeFocused()
      await testInfo.attach(`aut-2258-einlagern-tab-saison-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  /** Console errors, page errors and >= 400 responses of the flow; each AUT-2096 test asserts them empty. */
  function collectBrowserErrors(page: Page) {
    const errors: string[] = []
    page.on('console', (msg) => { if (msg.type() === 'error') errors.push(`console: ${msg.text()}`) })
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`) })
    return errors
  }
  const SAME = EINLAGERN.sameSeason
  const existingSummer = {
    ...newSet, id: 'tyre-set-summer', label: 'Sommer W-1130R', season: 'SUMMER', vehicleId: 'veh-1130',
    number: 'TS-000004',
  }
  async function mockVehicleSets(page: Page, sets: unknown[]) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1130'), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: sets }) }))
  }

  for (const width of [1280, 375]) {
    test(`AUT-2096: WHEN the vehicle already has a stored summer set THEN the dialog shows its place and a second set needs confirmation (${width})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 800 })
      const errors = collectBrowserErrors(page)
      const { created } = await mockEinlagernRoutes(page)
      await mockVehicleSets(page, [{ ...existingSummer, status: 'IN_STORAGE', locationCode: 'RL-A', binLabel: 'R-01' }])
      const dialog = await openFlowFromList(page)
      await dialog.getByRole('combobox', { name: new RegExp(EINLAGERN.customer) }).click()
      await page.getByRole('option', { name: /Anna Berger/ }).click()
      await dialog.getByLabel(EINLAGERN.season).selectOption('SUMMER')

      const hint = dialog.getByTestId('same-season-sets')
      await expect(hint).toContainText('Bereits eingelagert in RL-A · R-01')
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-2096-stored-set-warning-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await expect(dialog.getByRole('button', { name: EINLAGERN.submit })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(EINLAGERN.reason.set)
      expect(created).toHaveLength(0)
      await testInfo.attach(`aut-2096-duplicate-unconfirmed-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  test('AUT-2096: WHEN the vehicle has its summer set on the vehicle THEN it can be stored again from the dialog as a check-in', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = collectBrowserErrors(page)
    const { created, checkIns } = await mockEinlagernRoutes(page)
    await mockVehicleSets(page, [{ ...existingSummer, status: 'ON_VEHICLE', locationId: null, locationCode: null }])
    const dialog = await openFlowFromList(page)
    await dialog.getByRole('combobox', { name: new RegExp(EINLAGERN.customer) }).click()
    await page.getByRole('option', { name: /Anna Berger/ }).click()
    await dialog.getByLabel(EINLAGERN.season).selectOption('SUMMER')
    const hint = dialog.getByTestId('same-season-sets')
    await expect(hint).toContainText(SAME.onVehicle)
    await testInfo.attach('aut-2096-on-vehicle-reuse-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await hint.getByRole('button', { name: SAME.reuse }).click()
    const checkInDialog = page.getByRole('dialog', { name: EINLAGERN.titleExisting })
    await expect(checkInDialog).toBeVisible()
    await expect(checkInDialog.getByLabel(EINLAGERN.customer)).toHaveCount(0)
    await fillEinlagernTreads(page)
    await checkInDialog.getByRole('combobox', { name: EINLAGERN.rack }).click()
    await page.getByRole('option', { name: /QA1130R-R01/ }).click()
    await testInfo.attach('aut-2096-reuse-check-in-form-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await checkInDialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(page.getByText(EINLAGERN.success)).toBeVisible()
    expect(checkIns).toHaveLength(1)
    expect(checkIns[0]).toContain('/tyre-sets/tyre-set-summer/check-in')
    expect(created).toHaveLength(0)
    expect(errors).toEqual([])
  })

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
})
