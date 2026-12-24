import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { waitForDeNamespace } from './helpers/wait-for-i18n'
import { expectNoPageScroll } from './utils/phone-layout'
import deInventory from '../../../locales/de/inventory.json' with { type: 'json' }
import deNav from '../../../locales/de/nav.json' with { type: 'json' }

/**
 * AUT-4182: the mechanic finds a set by plate, bin or TS number and books Einlagern, Umlagern and Auslagern with the
 * Fach. No customer data, no fee, no Entsorgen.
 */
const search = deInventory.tyreStorage.floorSearch
const SET_ID = 'tyre-set-1'
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const racks = [{ id: 'loc-1', code: 'RACK-A', name: 'Regal A', type: 'customer_storage' }]

function tyreSet(patch: Record<string, unknown> = {}) {
  return {
    id: SET_ID, number: 'TS-000042', vehicleId: 'veh-1', siteId: 'site-1', locationId: null, locationCode: null,
    label: 'Winter W-TEST-1', season: 'WINTER', tyreCount: 4, rimType: 'ALLOY', brand: null, model: null,
    dimension: '225/45 R18', dotCodes: [], treadDepthMm: null, conditionNotes: null, status: 'ON_VEHICLE',
    storedSince: null, plannedSwapOn: null, binLabel: null, vehiclePlate: 'W-TEST-1', events: [],
    ...patch,
  }
}

const hit = { id: SET_ID, number: 'TS-000042', season: 'WINTER', status: 'ON_VEHICLE', vehiclePlate: 'W-TEST-1', locationCode: null, binLabel: null }

function collectProblems(page: Page) {
  const problems: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) problems.push(`${response.status()}: ${response.url()}`)
  })
  return problems
}

async function mockApis(page: Page, rackList: unknown[] = racks) {
  const booked: Array<{ action: string; body: Record<string, unknown> }> = []
  let current = tyreSet()
  await page.addInitScript(() => {
    localStorage.setItem('e2e-active-role', 'TECH')
    localStorage.setItem('e2e-active-site-id', 'site-1')
  })
  const api = (path: string) => AutoCorePage.apiRouteMatcher(path)
  await page.route(api('/api/saved-views'), (route) => route.fulfill(json([])))
  await page.route(api('/api/me/sites'), (route) => route.fulfill(json([{ id: 'site-1', code: 'W1', name: 'Filiale Wien', legalEntityId: 'le-1' }])))
  await page.route(api('/api/mechanic/queue'), (route) => route.fulfill(json({ data: [] })))
  await page.route(api('/api/hr/me/clock'), (route) =>
    route.fulfill(json({ state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route(api('/api/tyre-sets/search'), (route) => {
    const q = new URL(route.request().url()).searchParams.get('q')?.toLowerCase() ?? ''
    return route.fulfill(json({ data: 'w-test-1'.includes(q) ? [hit] : [], hasMore: false }))
  })
  await page.route(api('/api/tyre-sets/racks'), (route) => route.fulfill(json(rackList)))
  await page.route(api('/api/tyre-sets/bin-occupancy'), (route) => route.fulfill(json({ occupants: [], suggestedBinLabel: '' })))
  await page.route(api(`/api/tyre-sets/${SET_ID}`), (route) => route.fulfill(json(current)))
  const after: Record<string, (body: Record<string, unknown>) => Record<string, unknown>> = {
    'check-in': (body) => ({ status: 'IN_STORAGE', locationId: 'loc-1', locationCode: 'RACK-A', binLabel: body.binLabel }),
    move: (body) => ({ status: 'IN_STORAGE', locationId: 'loc-1', locationCode: 'RACK-A', binLabel: body.binLabel }),
    'check-out': () => ({ status: 'ON_VEHICLE', locationId: null, locationCode: null }),
  }
  for (const action of Object.keys(after)) {
    await page.route(api(`/api/tyre-sets/${SET_ID}/${action}`), (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>
      booked.push({ action, body })
      current = tyreSet({ ...current, ...after[action](body) })
      return route.fulfill(json(current))
    })
  }
  return booked
}

async function openSearch(page: Page) {
  await new AutoCorePage(page, 'Reifenlager').navigate('/workshop/tyre-storage')
  await waitForDeNamespace(page, 'inventory')
  await expect(page.getByRole('heading', { name: search.title })).toBeVisible({ timeout: 15_000 })
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectTouchTarget(locator: ReturnType<Page['getByRole']>) {
  await expect.poll(async () => Math.round((await locator.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
}

async function bookWithBin(page: Page, actionName: string, bin: string) {
  await page.getByRole('button', { name: actionName, exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.locator('#tyre-action-location').click()
  await page.getByRole('option', { name: 'Regal A · RACK-A' }).click()
  await dialog.locator('#tyre-action-bin').fill(bin)
  return dialog
}

for (const viewport of [
  { width: 375, height: 812 },
  { width: 1024, height: 768 },
]) {
  test.describe(`Mechanic tyre storage (AUT-4182, ${viewport.width}px)`, () => {
    test.use({ viewport })

    test('WHEN a mechanic searches by plate and books Einlagern, Umlagern and Auslagern THEN each posts with the Fach', async ({ page }, testInfo) => {
      const problems = collectProblems(page)
      const booked = await mockApis(page)
      await new AutoCorePage(page, '').navigate('/mechanic/queue')
      const navEntry = page.getByRole('link', { name: deNav.phoneNav.tyreStorage })
      await expectTouchTarget(navEntry)
      await navEntry.click()
      await waitForDeNamespace(page, 'inventory')
      await page.getByLabel(search.label).fill('w-test')
      const result = page.getByRole('link', { name: /W-TEST-1/ })
      await expectTouchTarget(result)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `mechanic-tyre-search-hit-de-${viewport.width}`)

      await result.click()
      await expect(page.getByRole('button', { name: deInventory.actions.checkIn, exact: true })).toBeVisible()
      await expect(page.getByRole('button', { name: deInventory.actions.dispose })).toHaveCount(0)
      await expect(page.locator('a[href^="/customers/"], a[href^="tel:"]')).toHaveCount(0)

      const dialog = await bookWithBin(page, deInventory.actions.checkIn, 'M-12')
      await expect(dialog.locator('#tyre-action-order')).toHaveCount(0)
      await expect(dialog.getByTestId('storage-fee-option')).toHaveCount(0)
      await shot(page, testInfo, `mechanic-tyre-checkin-dialog-de-${viewport.width}`)
      await dialog.locator('button[type="submit"]').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('paragraph').filter({ hasText: 'M-12' }).filter({ visible: true })).toBeVisible()
      await shot(page, testInfo, `mechanic-tyre-stored-de-${viewport.width}`)

      const move = await bookWithBin(page, deInventory.actions.move, 'M-13')
      await move.locator('button[type="submit"]').click()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await expect(page.getByRole('paragraph').filter({ hasText: 'M-13' }).filter({ visible: true })).toBeVisible()
      await shot(page, testInfo, `mechanic-tyre-moved-de-${viewport.width}`)

      await page.getByRole('button', { name: deInventory.actions.checkOut, exact: true }).click()
      await page.getByRole('dialog').locator('button[type="submit"]').click()
      await expect(page.getByRole('button', { name: deInventory.actions.checkIn, exact: true })).toBeEnabled()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await shot(page, testInfo, `mechanic-tyre-checked-out-de-${viewport.width}`)

      expect(booked.map((entry) => entry.action)).toEqual(['check-in', 'move', 'check-out'])
      expect(booked[0].body).toMatchObject({ locationId: 'loc-1', binLabel: 'M-12' })
      expect(booked[1].body).toMatchObject({ locationId: 'loc-1', binLabel: 'M-13' })
      expect(booked[0].body).not.toHaveProperty('billStorageFee')
      expect(problems).toEqual([])
    })

    test('WHEN the search is empty or finds nothing THEN the page says so', async ({ page }, testInfo) => {
      await mockApis(page)
      await openSearch(page)
      await expect(page.getByText(search.hint)).toBeVisible()
      await shot(page, testInfo, `mechanic-tyre-search-start-de-${viewport.width}`)
      await page.getByLabel(search.label).fill('ZZZ')
      await expect(page.getByText(search.empty)).toBeVisible()
      await shot(page, testInfo, `mechanic-tyre-search-empty-de-${viewport.width}`)
    })
  })
}

test.describe('Mechanic tyre storage errors and palette (AUT-4182, 375px)', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('WHEN the search fails THEN an error with Erneut versuchen shows and recovers', async ({ page }, testInfo) => {
    await mockApis(page)
    let failing = true
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/search'), (route) =>
      route.fulfill(failing ? json({ message: 'boom' }, 500) : json({ data: [hit], hasMore: false })),
    )
    await openSearch(page)
    await page.getByLabel(search.label).fill('W-TEST')
    await expect(page.getByRole('alert')).toHaveText(search.failed, { timeout: 15_000 })
    await shot(page, testInfo, 'mechanic-tyre-search-error-de-375')
    failing = false
    await page.getByRole('button', { name: 'Erneut versuchen' }).click()
    await expect(page.getByRole('link', { name: /W-TEST-1/ })).toBeVisible()
  })

  test('WHEN more sets match than are listed THEN the page asks to narrow the search', async ({ page }, testInfo) => {
    await mockApis(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/tyre-sets/search'), (route) =>
      route.fulfill(json({ data: [hit], hasMore: true })),
    )
    await openSearch(page)
    await page.getByLabel(search.label).fill('W-TEST')
    await expect(page.getByText(search.more)).toBeVisible()
    await shot(page, testInfo, 'mechanic-tyre-search-more-de-375')
  })

  test('WHEN the site has no tyre rack THEN the mechanic sees the hint without a link to settings', async ({ page }, testInfo) => {
    await mockApis(page, [])
    await new AutoCorePage(page, '').navigate(`/workshop/tyre-storage/${SET_ID}`)
    await waitForDeNamespace(page, 'inventory')
    await page.getByRole('button', { name: deInventory.actions.checkIn, exact: true }).click()
    const hint = page.getByTestId('no-rack-hint')
    await expect(hint).toContainText(deInventory.tyreStorage.actionDialog.noRack)
    await expect(hint.getByRole('link')).toHaveCount(0)
    await shot(page, testInfo, 'mechanic-tyre-no-rack-de-375')
  })

  test('WHEN a mechanic opens Cmd+K THEN Reifensatz suchen opens the search', async ({ page }, testInfo) => {
    await mockApis(page)
    await new AutoCorePage(page, '').navigate('/mechanic/queue')
    await page.getByRole('button', { name: deNav.phoneNav.search }).click()
    const entry = page.getByRole('option', { name: new RegExp(deNav.globalSearch.quickActions.tyreSearch.label) })
    await expect(entry).toBeVisible()
    await shot(page, testInfo, 'mechanic-tyre-search-palette-de-375')
    await entry.click()
    await expect(page.getByRole('heading', { name: search.title })).toBeVisible()
  })
})
