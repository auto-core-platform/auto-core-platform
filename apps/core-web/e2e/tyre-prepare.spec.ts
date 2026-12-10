import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'

type Item = {
  workshopOrderId: string
  orderNumber: string
  scheduledStartAt: string
  bayName: string | null
  plate: string | null
  customerName: string
  tyreSetId: string
  setLabel: string
  season: 'WINTER'
  locationCode: string | null
  binLabel: string | null
  worstStatus: 'GOOD' | 'RECOMMENDED' | 'URGENT' | null
  dotWarning: boolean
  setSource: 'ORDER_LINK'
  prepared: boolean
  preparedAt: string | null
}

// The server owns the target date: a Friday with Saturday closed gives Monday (fixture, never compared with "today").
const TARGET_DATE = '2026-12-07'

function makeItem(id: string, overrides: Partial<Item>): Item {
  return {
    workshopOrderId: `order-${id}`,
    orderNumber: `WA-${id}`,
    scheduledStartAt: '2026-12-07T08:00:00.000Z',
    bayName: 'Bay 1',
    plate: `W-${id}`,
    customerName: 'Muster GmbH',
    tyreSetId: `set-${id}`,
    setLabel: 'Winter 205/55 R16',
    season: 'WINTER',
    locationCode: 'R1',
    binLabel: 'F1',
    worstStatus: 'GOOD',
    dotWarning: false,
    setSource: 'ORDER_LINK',
    prepared: false,
    preparedAt: null,
    ...overrides,
  }
}

function seedItems(): Item[] {
  return [
    makeItem('B', { locationCode: 'R3', binLabel: 'F2', scheduledStartAt: '2026-12-07T07:00:00.000Z', worstStatus: 'URGENT' }),
    makeItem('A', { locationCode: 'R1', binLabel: 'F4', dotWarning: true }),
    makeItem('C', { locationCode: 'R2', binLabel: 'F1', worstStatus: 'RECOMMENDED' }),
  ]
}

async function mockBootstrap(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockFinanceSettings()) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) }),
  )
}

async function mockPrepareApi(page: Page, items: Item[]) {
  const state = { items, puts: 0, deletes: 0, conflictOnDelete: false }
  await page.route('**/api/tyre-sets/prepare*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ targetDate: TARGET_DATE, leadWorkingDays: 1, state: 'OK', items: state.items }),
    }),
  )
  await page.route('**/api/tyre-sets/*/preparations**', async (route) => {
    const request = route.request()
    const tyreSetId = request.url().split('/api/tyre-sets/')[1].split('/')[0]
    const target = state.items.find((entry) => entry.tyreSetId === tyreSetId)
    if (!target) return route.fulfill({ status: 404, body: '{}' })
    if (request.method() === 'DELETE' && state.conflictOnDelete) {
      // Somebody else changed the row: the next list read shows it as open again.
      state.conflictOnDelete = false
      target.prepared = false
      target.preparedAt = null
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ statusCode: 409, code: 'TYRE_PREPARATION_CHANGED' }) })
    }
    if (request.method() === 'PUT') {
      state.puts += 1
      target.prepared = true
      target.preparedAt = '2026-12-06T10:00:00.000Z'
    } else {
      state.deletes += 1
      target.prepared = false
      target.preparedAt = null
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ tyreSetId, workshopOrderId: target.workshopOrderId, prepared: target.prepared, preparedAt: target.preparedAt }),
    })
  })
  return state
}

async function enableFlag(page: Page, role = 'ADMIN') {
  await page.addInitScript((r) => {
    window.localStorage.setItem('e2e-tyre-prepare-list-enabled', 'true')
    window.localStorage.setItem('e2e-active-role', r)
  }, role)
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  // Let colour transitions and toast animations finish before the screenshot.
  await page.waitForTimeout(500)
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)).toBe(false)
}

test.describe('Reifen vorbereiten (AUT-1140)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`Scenarios 1, 2, 7: list shows the server date, sorted by Regal · Fach, tick with undo at ${width}px`, async ({ page }, testInfo) => {
      await enableFlag(page)
      await mockBootstrap(page)
      const state = await mockPrepareApi(page, seedItems())
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/tyre-storage/prepare')

      await expect(page.getByRole('heading', { name: 'Reifen vorbereiten' })).toBeVisible()
      await expect(page.getByText(/07\.12\.2026/).first()).toBeVisible()
      const bins = page.locator('li p.text-2xl')
      await expect(bins).toHaveText(['R1 · F4', 'R2 · F1', 'R3 · F2'])
      await expectNoOverflow(page)
      for (const toggle of await page.getByRole('button', { name: 'Bereitgestellt' }).all()) {
        expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      }
      await attach(page, testInfo, `tyre-prepare-list-sorted-de-${width}`)

      const first = page.getByTestId('prepare-row-order-A:set-A').getByRole('button', { name: 'Bereitgestellt' })
      await first.click()
      await expect(first).toHaveAttribute('aria-pressed', 'true')
      await expect(page.getByText('Rückgängig')).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await attach(page, testInfo, `tyre-prepare-ticked-undo-toast-de-${width}`)

      await page.getByRole('button', { name: 'Rückgängig' }).click()
      await expect(first).toHaveAttribute('aria-pressed', 'false')
      expect(state.puts).toBe(1)
      expect(state.deletes).toBe(1)
      await attach(page, testInfo, `tyre-prepare-undone-de-${width}`)
    })
  }

  test('Scenario 5: Cmd+K marks the selected row as prepared', async ({ page }, testInfo) => {
    await enableFlag(page)
    await mockBootstrap(page)
    const state = await mockPrepareApi(page, seedItems())
    await page.goto('/workshop/tyre-storage/prepare')
    const row = page.getByTestId('prepare-row-order-A:set-A')
    await row.getByRole('button', { name: 'Bereitgestellt' }).focus()

    await page.keyboard.press('Control+k')
    await page.getByRole('option', { name: /Als bereitgestellt markieren/ }).click()

    await expect(row.getByRole('button', { name: 'Bereitgestellt' })).toHaveAttribute('aria-pressed', 'true')
    expect(state.puts).toBe(1)
    await attach(page, testInfo, 'tyre-prepare-cmdk-marked-de-1280')
  })

  test('Scenario 6: the print view is A4 with tick boxes and without app chrome', async ({ page }, testInfo) => {
    await enableFlag(page)
    await mockBootstrap(page)
    await mockPrepareApi(page, seedItems())
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.goto(`/workshop/tyre-storage/prepare/print?date=${TARGET_DATE}`)
    await expect(page.getByTestId('prepare-print-box')).toHaveCount(3)

    await page.emulateMedia({ media: 'print' })

    await expect(page.getByRole('navigation')).toBeHidden()
    await expect(page.getByRole('button', { name: 'Drucken' })).toBeHidden()
    await expect(page.getByRole('table')).toBeVisible()
    // The sheet starts at the page edge and is not pushed right by the hidden sidebar.
    const sheet = await page.locator('#prepare-print-sheet').boundingBox()
    expect(sheet?.x).toBeLessThanOrEqual(1)
    expect(sheet?.width).toBeGreaterThanOrEqual(790)
    await attach(page, testInfo, 'tyre-prepare-print-a4-de')
  })

  test('Scenario 8: flag off gives no route, no dashboard tile and no Cmd+K entry', async ({ page }, testInfo) => {
    await mockBootstrap(page)
    await page.goto('/workshop/tyre-storage/prepare')
    await expect(page.getByRole('heading', { name: 'Reifen vorbereiten' })).toHaveCount(0)

    await page.goto('/dashboard')
    await expect(page.locator('a[href="/settings"]')).toBeVisible()
    await expect(page.getByText('Reifen vorbereiten')).toHaveCount(0)
    await page.keyboard.press('Control+k')
    await page.getByPlaceholder(/Teile, Kunden/).fill('Reifen vorbereiten')
    await expect(page.getByRole('option', { name: /Reifen vorbereiten/ })).toHaveCount(0)
    await attach(page, testInfo, 'tyre-prepare-flag-off-de-1280')
  })

  test('Scenario 4: the dashboard tile follows a change made in the list and links to it', async ({ page }, testInfo) => {
    // Realtime is switched off in e2e mode, so this shows the tile reading the changed server state; the socket event itself is covered by dashboard-tyre-prepare-refetch.test.tsx.
    await enableFlag(page)
    await mockBootstrap(page)
    await mockPrepareApi(page, seedItems())
    await page.goto('/dashboard')
    const tileLink = page.getByRole('link', { name: /Reifen vorbereiten/ })
    const tile = page.locator('.rounded-xl').filter({ has: tileLink })
    await expect(tile).toContainText('3 / 3 offen')
    await expect(tile).toContainText('1 dringend')
    await attach(page, testInfo, 'tyre-prepare-dashboard-tile-de-1280')

    await tileLink.click()
    await expect(page).toHaveURL(/\/workshop\/tyre-storage\/prepare$/)
    await page.getByTestId('prepare-row-order-A:set-A').getByRole('button', { name: 'Bereitgestellt' }).click()
    await expect(page.getByText('2 von 3 offen')).toBeVisible()
    await page.goto('/dashboard')
    await expect(page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: /Reifen vorbereiten/ }) })).toContainText('2 / 3 offen')
    await attach(page, testInfo, 'tyre-prepare-dashboard-tile-updated-de-1280')
  })

  test('Scenario 3: a 409 on untick refreshes the list and shows a toast', async ({ page }, testInfo) => {
    await enableFlag(page)
    await mockBootstrap(page)
    const items = seedItems()
    items[1].prepared = true
    items[1].preparedAt = '2026-12-06T10:00:00.000Z'
    const state = await mockPrepareApi(page, items)
    state.conflictOnDelete = true
    await page.goto('/workshop/tyre-storage/prepare')
    const toggle = page.getByTestId('prepare-row-order-A:set-A').getByRole('button', { name: 'Bereitgestellt' })
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')

    await toggle.click()

    await expect(page.getByText('Geändert. Liste aktualisiert.')).toBeVisible()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(page.getByText('3 von 3 offen')).toBeVisible()
    await attach(page, testInfo, 'tyre-prepare-conflict-refetch-de-1280')
  })

  test('Scenario 2: TECH opens the list from the mechanic shell and ticks a row', async ({ page }, testInfo) => {
    await enableFlag(page, 'TECH')
    await mockBootstrap(page)
    const state = await mockPrepareApi(page, seedItems())
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/mechanic/queue')
    await page.getByRole('link', { name: 'Reifen' }).click()
    await expect(page).toHaveURL(/\/workshop\/tyre-storage\/prepare$/)

    const toggle = page.getByTestId('prepare-row-order-A:set-A').getByRole('button', { name: 'Bereitgestellt' })
    await toggle.click()

    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(state.puts).toBe(1)
    await attach(page, testInfo, 'tyre-prepare-tech-ticked-de-375')

    // The print link works for TECH too (it opens in a new tab; the mocks live on this page, so follow its href here).
    const href = await page.getByRole('link', { name: 'Drucken' }).getAttribute('href')
    await page.goto(href ?? '')
    await expect(page.getByTestId('prepare-print-box')).toHaveCount(3)
  })
})
