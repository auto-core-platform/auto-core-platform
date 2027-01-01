import { test, expect, type Locator, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
import { DE_INVENTORY } from './helpers/de-inventory'
import { collectFlowErrors } from './helpers/flow-errors'
import { mockScopeContextHandshake } from './utils/scope-context-handshake'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'
import { measurement } from '../src/features/tyre-report/tyre-report.test-fixtures'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import enWorkshop from '../../../locales/en/workshop.json' with { type: 'json' }
import enInventory from '../../../locales/en/inventory.json' with { type: 'json' }
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }
import enErrors from '../../../locales/en/errors.json' with { type: 'json' }

/** AUT-2099: storage fee per season on the order at check-in, and the "Gebühr offen" list filter. */

const EINLAGERN = DE_INVENTORY.tyreStorage.einlagern
const FEE = DE_INVENTORY.tyreStorage.fee
const FILTERS = DE_INVENTORY.tyreStorage.list.filters
const TREAD_LABEL = deWorkshop.tyreReport.positions
const TREAD_FIELD = 'Geringste Profiltiefe (mm)'

const baseSet = {
  customerId: 'cust-1',
  vehicleId: 'veh-1',
  siteId: 'site-1',
  tyreCount: 4,
  rimType: 'ALLOY',
  dotCodes: [],
  events: [],
  customerName: 'Demo Kunde',
  season: 'WINTER',
  status: 'IN_STORAGE',
  locationId: 'loc-1',
  locationCode: 'RACK-A',
  plannedSwapOn: '2027-03-01',
  binLabel: 'R3-F2-07',
  latestMeasurement: { ...measurement, wheels: measurement.wheels.map((wheel) => ({ ...wheel, season: 'WINTER' })) },
}
const unbilledSet = { ...baseSet, id: 'set-open', number: 'TS-000101', label: 'Winter offen', vehiclePlate: 'W-OPEN-1', storageFeePeriod: null, storageFeeOpen: true }
const billedSet = { ...baseSet, id: 'set-billed', number: 'TS-000102', label: 'Winter berechnet', vehiclePlate: 'W-PAID-2', storageFeePeriod: '2026-W', storageFeeOpen: false }
const returnedSet = { ...unbilledSet, id: 'set-back', number: 'TS-000103', label: 'Winter zurück', status: 'RETURNED', locationId: null, locationCode: null }

const settingsWithFee = {
  recommendationOverrides: {},
  summerSwapMonth: 4,
  summerSwapDay: 15,
  winterSwapMonth: 10,
  winterSwapDay: 15,
  dueForSwapDays: 14,
  tyreQrScanEnabled: false,
  tyrePrepareListEnabled: false,
  tyreStorageReceiptEnabled: false,
  prepareLeadWorkingDays: 1,
  storageFeeCents: 4500,
  storageFeeDescription: 'Einlagerung Winterräder',
  storageFeeCurrentPeriod: '2026-W',
  storageFeeGraceWeeks: 6,
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockCommon(page: Page, settings: Record<string, unknown>) {
  await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'ADMIN'))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/settings'), (route) => json(route, settings))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) =>
    json(route, [{ id: 'loc-1', code: 'RACK-A', name: 'Rack A', type: 'customer_storage' }]),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    json(route, [{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }]),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/bays'), (route) => json(route, { data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/due-for-swap'), (route) => json(route, { data: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => json(route, []))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/bin-occupancy'), (route) => json(route, { occupants: [], suggestedBinLabel: 'R-01' }))
  await page.route(/\/api\/tyre-sets\/[^/]+\/tyre-measurements\/media/, (route) => json(route, { data: [] }))
  await page.route(/\/api\/workshop\/orders\/[^/]+\/vat-rates$/, (route) => json(route, { PART: '20.00', LABOR: '20.00', FEE: '20.00' }))
}

async function mockReturnedSetWithOrder(page: Page) {
  const order = {
    ...createMockWorkshopOrder({ id: 'wo-2099', order_number: 'WO-2026-0099', status: 'SCHEDULED' }),
    scheduled_start_at: '2026-12-11T09:00:00.000Z',
    createdAt: '2026-12-01T08:00:00.000Z',
  }
  const checkIns: Record<string, unknown>[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/set-back'), (route) => json(route, returnedSet))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-1'), (route) => json(route, { data: [] }))
  await page.route(/\/api\/tyre-sets\/set-back\/check-in$/, (route) => {
    checkIns.push(route.request().postDataJSON() as Record<string, unknown>)
    return json(route, { ...returnedSet, status: 'IN_STORAGE', locationId: 'loc-1', storageFeePeriod: '2026-W' })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    const matches = new URL(route.request().url()).searchParams.get('vehicleId') === 'veh-1'
    return json(route, createMockListResponse(matches ? [order] : []))
  })
  return checkIns
}

/** The order as the check-in leaves it: the storage fee is a FEE line on the first task. */
async function mockOrderWithFeeLine(page: Page, current: () => Record<string, unknown> = () => ({})) {
  const base = createMockWorkshopOrder({ id: 'wo-2099', order_number: 'WO-2026-0099', status: 'SCHEDULED' })
  const order = {
    ...base,
    loanerBooking: null,
    tasks: [
      {
        id: 'task-fee',
        title: 'General Service',
        done: false,
        status: 'NOT_STARTED',
        mechanicNotes: '',
        lineItems: [{ id: 'line-fee', type: 'FEE', itemNo: 'EINL', description: 'Einlagerung Winterräder', qty: 1, unitPrice: 45 }],
      },
    ],
  }
  const emptyPaths = [
    '/api/finance/settings',
    '/api/settings/catalog-providers',
    '/api/workshop-orders/inspection-device-sources',
    '/api/workshop-orders/wo-2099/measurements',
    '/api/workshop-orders/wo-2099/tyre-measurements',
    '/api/workshop-orders/wo-2099/tyre-measurements/media',
    '/api/vehicles/veh-123/inspection-records',
    '/api/vehicles/veh-123/notices',
    '/api/workshop/orders/wo-2099/estimates',
    '/api/workshop/orders/wo-2099/communications',
    '/api/workshop/orders/wo-2099/warranty-claims',
  ]
  for (const path of emptyPaths) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, { data: [] }))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) => json(route, { mechanics: [], bays: [], resources: [] }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/veh-123'), (route) => json(route, base.vehicle))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-2099/mechanic-findings'), (route) => json(route, []))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/wo-2099'), (route) => json(route, { ...order, ...current() }))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/by-vehicle/veh-123'), (route) => json(route, { data: [] }))
  await mockScopeContextHandshake(page)
}

async function fillTreads(page: Page) {
  for (const position of ['FL', 'FR', 'RL', 'RR'] as const) {
    await page.getByLabel(`${TREAD_LABEL[position]} ${TREAD_FIELD}`).fill('4,5')
  }
}

async function startReEinlagern(page: Page): Promise<Locator> {
  await page.clock.setFixedTime(new Date('2026-12-11T09:00:00+01:00'))
  await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/set-back')
  await waitForDeNamespace(page, 'inventory')
  await page.getByRole('button', { name: DE_INVENTORY.actions.checkIn }).click()
  const dialog = page.getByRole('dialog', { name: EINLAGERN.titleExisting })
  await fillTreads(page)
  await page.getByRole('navigation', { name: EINLAGERN.stepsAria }).getByRole('button', { name: EINLAGERN.steps.storage }).click()
  await page.getByRole('combobox', { name: EINLAGERN.rack }).click()
  await page.getByRole('option', { name: /RACK-A/ }).click()
  return dialog
}

test.describe('AUT-2099: Einlagerungsgebühr', () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    test(`WHEN a set is checked in with an order and the fee is ticked THEN the check-in asks the API to bill it (${viewport.width})`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      await page.setViewportSize(viewport)
      await mockCommon(page, settingsWithFee)
      const checkIns = await mockReturnedSetWithOrder(page)
      const dialog = await startReEinlagern(page)

      const fee = dialog.getByRole('checkbox', { name: /Einlagerungsgebühr.*54,00 inkl\. MwSt\. \(€\s45,00 netto\)/ })
      await expect(fee).toBeChecked()
      expect((await fee.locator('xpath=ancestor::label[1]').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-2099-fee-offered-ticked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
      await expect(dialog).toBeHidden()
      expect(checkIns).toHaveLength(1)
      expect(checkIns[0]).toMatchObject({ workshopOrderId: 'wo-2099', billStorageFee: true })
      expect(flowErrors).toEqual([])
    })
  }

  test('WHEN the fee was billed at check-in THEN the order shows the Einlagerung position', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCommon(page, settingsWithFee)
    const checkIns = await mockReturnedSetWithOrder(page)
    await mockOrderWithFeeLine(page)
    const dialog = await startReEinlagern(page)
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(dialog).toBeHidden()
    expect(checkIns[0]).toMatchObject({ workshopOrderId: 'wo-2099', billStorageFee: true })

    await page.goto('/workshop/orders/wo-2099')
    await page.getByRole('button', { name: /General Service/ }).first().click()
    const row = page.getByRole('row').filter({ hasText: 'Einlagerung Winterräder' })
    await expect(row).toHaveCount(1)
    await expect(row).toContainText('EINL')
    await expect(row.getByLabel(deWorkshop.taskLineEditor.unitPriceAria.replace('{{name}}', 'Einlagerung Winterräder'))).toHaveValue('45,00')
    await row.scrollIntoViewIfNeeded()
    await expect(row).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('WO-2026-0099').first()).toBeVisible()
    await testInfo.attach('aut-2099-fee-line-on-order-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })

  test('WHEN the fee is unticked THEN the check-in is sent without a fee', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCommon(page, settingsWithFee)
    const checkIns = await mockReturnedSetWithOrder(page)
    const dialog = await startReEinlagern(page)

    const fee = dialog.getByRole('checkbox', { name: /Einlagerungsgebühr/ })
    await fee.click()
    await expect(fee).not.toBeChecked()
    await testInfo.attach('aut-2099-fee-unticked-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
    await expect(dialog).toBeHidden()
    expect(checkIns).toHaveLength(1)
    expect(checkIns[0].billStorageFee).toBeUndefined()
    expect(flowErrors).toEqual([])
  })

  test('WHEN no fee is configured THEN the check-in offers no fee option (empty state)', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCommon(page, { ...settingsWithFee, storageFeeCents: null, storageFeeDescription: null, storageFeeCurrentPeriod: null })
    await mockReturnedSetWithOrder(page)
    const dialog = await startReEinlagern(page)

    await expect(page.getByRole('combobox', { name: EINLAGERN.order })).toContainText('WO-2026-0099')
    await expect(dialog.getByTestId('storage-fee-option')).toHaveCount(0)
    expect(flowErrors).toEqual([])
    await testInfo.attach('aut-2099-no-fee-configured-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  for (const locale of ['de', 'en'] as const) {
    test(`WHEN the fee of this season is already billed THEN the check-in says so (${locale}, AUT-4158)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 375, height: 812 })
      await mockCommon(page, settingsWithFee)
      await mockReturnedSetWithOrder(page)
      // A colleague billed the fee after this dialog loaded the set.
      await page.route(/\/api\/tyre-sets\/set-back\/check-in$/, (route) => json(route, { statusCode: 409, code: 'TYRE_FEE_ALREADY_BILLED', message: 'Conflict' }, 409))
      const dialog = await startReEinlagern(page)
      if (locale === 'en') {
        await page.evaluate(() => localStorage.setItem('acp:ui-language', 'en'))
        await page.reload()
        await page.getByRole('button', { name: enInventory.actions.checkIn }).click()
        const enDialog = page.getByRole('dialog')
        for (const position of ['FL', 'FR', 'RL', 'RR'] as const) {
          await page.getByLabel(`${enWorkshop.tyreReport.positions[position]} ${enWorkshop.tyreReport.treadLabel}`).fill('4.5')
        }
        await enDialog.getByRole('navigation').getByRole('button', { name: enInventory.tyreStorage.einlagern.steps.storage }).click()
        await page.getByRole('combobox', { name: enInventory.tyreStorage.einlagern.rack }).click()
        await page.getByRole('option', { name: /RACK-A/ }).click()
        await enDialog.getByRole('button', { name: enInventory.tyreStorage.einlagern.submit }).click()
      } else {
        await dialog.getByRole('button', { name: EINLAGERN.submit }).click()
      }
      const message = page.getByText((locale === 'de' ? deErrors : enErrors).codes.TYRE_FEE_ALREADY_BILLED).first()
      await expect(message).toBeVisible()
      await message.scrollIntoViewIfNeeded()
      await testInfo.attach(`aut-4158-fee-already-billed-${locale}-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN the order was open before the fee and its lines are saved THEN the conflict is shown and the fee stays (AUT-4158)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCommon(page, settingsWithFee)
    const line = (id: string, type: string, itemNo: string, description: string, unitPrice: number) => ({ id, type, itemNo, description, qty: 1, unitPrice })
    const labor = line('line-labor', 'LABOR', 'AW', 'Radwechsel', 20)
    const fee = line('line-fee', 'FEE', 'EINL', 'Einlagerung Winterräder', 39)
    const task = (lineItems: unknown[], lineItemsVersion: number) => ({
      tasks: [{ id: 'task-fee', title: 'General Service', done: false, status: 'NOT_STARTED', mechanicNotes: '', lineItems, lineItemsVersion }],
    })
    let feeAdded = false
    await mockOrderWithFeeLine(page, () => (feeAdded ? task([labor, fee], 1) : task([labor], 0)))
    const saves: Record<string, unknown>[] = []
    await page.route(/\/api\/workshop\/orders\/wo-2099\/tasks\/task-fee\/line-items$/, (route) => {
      saves.push(route.request().postDataJSON() as Record<string, unknown>)
      feeAdded = true
      return json(route, { statusCode: 409, code: 'WORKSHOP_LINE_ITEMS_VERSION_CONFLICT', message: 'Conflict' }, 409)
    })

    await page.goto('/workshop/orders/wo-2099')
    await page.getByRole('button', { name: /General Service/ }).first().click()
    const priceLabel = (name: string) => deWorkshop.taskLineEditor.unitPriceAria.replace('{{name}}', name)
    const price = page.getByLabel(priceLabel('Radwechsel'))
    await price.fill('25')
    await price.blur()

    await expect(page.getByText(deWorkshop.taskLineItems.toast.conflictStale)).toBeVisible()
    await expect(page.getByLabel(priceLabel('Einlagerung Winterräder'))).toHaveValue('39,00')
    expect(saves).toHaveLength(1)
    expect(saves[0]).toMatchObject({ expectedLineItemsVersion: 0 })
    await page.getByLabel(priceLabel('Einlagerung Winterräder')).evaluate((node) => node.scrollIntoView({ block: 'center' }))
    await testInfo.attach('aut-4158-stale-save-conflict-de-1280', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })

  test('WHEN the filter Gebühr offen is chosen THEN only sets without a fee for this season are requested and listed', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCommon(page, settingsWithFee)
    const requests = await mockCursorList(page, {
      path: '/api/tyre-sets',
      rows: [unbilledSet, billedSet],
      filterRows: (all, params) => (params.get('feeOpen') === 'true' ? all.filter((row) => row.storageFeePeriod !== '2026-W') : all),
    })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText('Winter berechnet').first()).toBeVisible()
    await expect(page.getByText('Winter offen').first()).toBeVisible()

    await page.getByTestId('tyre-fee-filter').click()
    await page.getByRole('option', { name: FILTERS.feeOpen }).click()
    await expect(page).toHaveURL(/fee=OPEN/)
    await expect(page.getByText('Winter berechnet')).toHaveCount(0)
    await expect(page.getByText('Winter offen').first()).toBeVisible()
    expect(requests.list.some((url) => url.searchParams.get('feeOpen') === 'true')).toBe(true)
    await testInfo.attach('aut-2099-fee-open-filter-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })

  test('WHEN every stored set is billed THEN the filter shows an empty list', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCommon(page, settingsWithFee)
    await mockCursorList(page, {
      path: '/api/tyre-sets',
      rows: [billedSet],
      filterRows: (all, params) => (params.get('feeOpen') === 'true' ? all.filter((row) => row.storageFeePeriod !== '2026-W') : all),
    })
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage?fee=OPEN')
    await waitForDeNamespace(page, 'inventory')
    await expect(page.getByText('Winter berechnet')).toHaveCount(0)
    await expect(page.getByTestId('tyre-filters-toggle')).toContainText('1')
    await testInfo.attach('aut-2099-fee-open-filter-empty-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })
})

/** A stored set with an open fee; billing it marks it billed for the mocked season. */
async function mockStoredSet(page: Page, result: 'billed' | 'order-closed' = 'billed') {
  const bills: Record<string, unknown>[] = []
  let billed = false
  const current = () => ({ ...unbilledSet, storageFeePeriod: billed ? '2026-W' : null, storageFeeOpen: !billed })
  const order = createMockWorkshopOrder({ id: 'wo-4159', order_number: 'WO-2026-4159', status: 'INTAKE' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/set-open'), (route) => json(route, current()))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => json(route, createMockListResponse([order])))
  await page.route(/\/api\/tyre-sets\/set-open\/storage-fee$/, (route) => {
    bills.push(route.request().postDataJSON() as Record<string, unknown>)
    if (result === 'order-closed') return json(route, { statusCode: 422, code: 'TYRE_FEE_ORDER_NOT_OPEN' }, 422)
    billed = true
    return json(route, current())
  })
  return { bills, current }
}

async function chooseOrder(page: Page, dialog: Locator) {
  await dialog.getByRole('combobox', { name: FEE.order }).click()
  await page.getByRole('option', { name: /WO-2026-4159/ }).click()
}

async function openSetPage(page: Page) {
  await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/set-open')
  await waitForDeNamespace(page, 'inventory')
}

test.describe('AUT-4159: Einlagerungsgebühr nachverrechnen', () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 375, height: 812 }]) {
    test(`WHEN a stored set with an open fee is billed on its page THEN no new check-in happens and the button is gone (${viewport.width})`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      await page.setViewportSize(viewport)
      await mockCommon(page, settingsWithFee)
      const { bills } = await mockStoredSet(page)
      await openSetPage(page)

      const open = page.getByRole('button', { name: FEE.bill })
      await expect.poll(async () => Math.round((await open.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await open.click()
      const dialog = page.getByRole('dialog', { name: FEE.bill })
      await expect(dialog).toContainText(/45,00 netto/)
      await expect(dialog.getByRole('button', { name: FEE.submit, exact: true })).toBeDisabled()
      await expect(dialog.getByTestId('disabled-reason')).toHaveText(FEE.orderReason)
      await expect(dialog.getByRole('link', { name: FEE.newOrder })).toHaveAttribute('href', /\/workshop\/intake\?vehicleId=veh-1/)
      await expect(async () => {
        const submitBox = await dialog.getByRole('button', { name: FEE.submit, exact: true }).boundingBox()
        const reasonBox = await dialog.getByTestId('disabled-reason').boundingBox()
        expect(reasonBox?.y ?? 0).toBeGreaterThan(submitBox?.y ?? Infinity)
      }).toPass()
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-4159-bill-fee-dialog-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await chooseOrder(page, dialog)
      await expect(dialog).toContainText(/54,00 inkl\. MwSt\. \(€\s45,00 netto\)/)
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-4195-bill-fee-gross-net-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await dialog.getByRole('button', { name: FEE.submit, exact: true }).click()
      await expect(dialog).toBeHidden()
      await expect(open).toHaveCount(0)
      expect(bills).toEqual([{ workshopOrderId: 'wo-4159' }])
      await testInfo.attach(`aut-4159-fee-billed-set-page-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(flowErrors).toEqual([])
    })

    test(`WHEN the fee is billed from the list Gebühr offen THEN the set leaves the list (${viewport.width})`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      await page.setViewportSize(viewport)
      await mockCommon(page, settingsWithFee)
      const { bills, current } = await mockStoredSet(page)
      await mockCursorList(page, {
        path: '/api/tyre-sets',
        rows: [unbilledSet],
        filterRows: (all) => (current().storageFeePeriod ? [] : all),
      })
      await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage?fee=OPEN')
      await waitForDeNamespace(page, 'inventory')

      const rowButton = page.getByRole('button', { name: FEE.bill, exact: true })
      await expect(rowButton).toBeVisible()
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-4159-fee-open-row-button-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      await rowButton.click()
      const dialog = page.getByRole('dialog', { name: FEE.bill })
      await chooseOrder(page, dialog)
      await dialog.getByRole('button', { name: FEE.submit, exact: true }).click()

      await expect(dialog).toBeHidden()
      await expect(page.getByText('Winter offen')).toHaveCount(0)
      expect(bills).toHaveLength(1)
      await testInfo.attach(`aut-4159-fee-open-list-after-billing-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(flowErrors).toEqual([])
    })
  }

  test('WHEN the chosen order is no longer open THEN the dialog stays and says why (error)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCommon(page, settingsWithFee)
    await mockStoredSet(page, 'order-closed')
    await openSetPage(page)
    await page.getByRole('button', { name: FEE.bill }).click()
    const dialog = page.getByRole('dialog', { name: FEE.bill })
    await chooseOrder(page, dialog)
    await dialog.getByRole('button', { name: FEE.submit, exact: true }).click()

    await expect(page.getByText(deErrors.codes.TYRE_FEE_ORDER_NOT_OPEN)).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await expect(dialog).toBeVisible()
    await testInfo.attach('aut-4159-bill-fee-order-closed-de-375', { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
  })

  test('WHEN a technician opens a stored set THEN there is no fee button and no settings request (403 role)', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await mockCommon(page, settingsWithFee)
    await page.addInitScript(() => localStorage.setItem('e2e-active-role', 'TECH'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/mechanic/queue'), (route) => json(route, []))
    await mockStoredSet(page)
    const settingsRequests: string[] = []
    page.on('request', (request) => { if (request.url().includes('/api/tyre-sets/settings')) settingsRequests.push(request.url()) })
    await openSetPage(page)

    await expect(page.getByRole('heading', { name: unbilledSet.label, exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: FEE.bill })).toHaveCount(0)
    expect(settingsRequests).toEqual([])
    await testInfo.attach('aut-4159-technician-no-fee-button-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })

  test('WHEN the fee is already billed for this season THEN the set offers no second billing', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockCommon(page, settingsWithFee)
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/set-billed'), (route) => json(route, billedSet))
    await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage/set-billed')
    await waitForDeNamespace(page, 'inventory')

    await expect(page.getByRole('button', { name: DE_INVENTORY.actions.checkOut })).toBeVisible()
    await expect(page.getByRole('button', { name: FEE.bill })).toHaveCount(0)
    await testInfo.attach('aut-4159-billed-set-no-second-fee-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(flowErrors).toEqual([])
  })
})
