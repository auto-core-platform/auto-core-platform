import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { collectFlowErrors } from './helpers/flow-errors'
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'
import deErrors from '../../../locales/de/errors.json' with { type: 'json' }

type Item = {
  workshopOrderId: string
  orderNumber: string
  scheduledStartAt: string
  bayName: string | null
  plate: string | null
  customerName: string
  tyreSetId: string
  setLabel: string
  setNumber: string
  sizes: string[]
  season: 'WINTER'
  locationCode: string | null
  binLabel: string | null
  worstStatus: 'GOOD' | 'RECOMMENDED' | 'URGENT' | null
  dotWarning: boolean
  setSource: 'ASSIGNED' | 'ORDER_LINK' | 'SEASON'
  needsSetChoice: boolean
  setAssignable: boolean
  prepared: boolean
  preparedAt: string | null
  occasion: string | null
  maybe: boolean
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
    setNumber: 'TS-000036',
    sizes: ['205/55 R16'],
    season: 'WINTER',
    locationCode: 'R1',
    binLabel: 'F1',
    worstStatus: 'GOOD',
    dotWarning: false,
    setSource: 'ORDER_LINK',
    needsSetChoice: false,
    setAssignable: true,
    prepared: false,
    preparedAt: null,
    occasion: 'Reifenwechsel',
    maybe: false,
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
      for (const toggle of await page.getByRole('button', { name: 'Bereitstellen' }).all()) {
        expect((await toggle.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      }
      await attach(page, testInfo, `tyre-prepare-list-sorted-de-${width}`)

      const row = page.getByTestId('prepare-row-order-A:set-A')
      await row.getByRole('button', { name: 'Bereitstellen' }).click()
      // AUT-2612: the done state is a check on the card, the button now says what it does.
      const undo = row.getByRole('button', { name: 'Zurücknehmen' })
      await expect(undo).toBeVisible()
      await expect(page.getByText('Rückgängig')).toBeVisible()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await attach(page, testInfo, `tyre-prepare-ticked-undo-toast-de-${width}`)

      await page.getByRole('button', { name: 'Rückgängig' }).click()
      await expect(row.getByRole('button', { name: 'Bereitstellen' })).toBeVisible()
      expect(state.puts).toBe(1)
      expect(state.deletes).toBe(1)
      await attach(page, testInfo, `tyre-prepare-undone-de-${width}`)
    })
  }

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
    await page.getByTestId('prepare-row-order-A:set-A').getByRole('button', { name: 'Bereitstellen' }).click()
    await expect(page.getByText('2 von 3 offen')).toBeVisible()
    await page.goto('/dashboard')
    await expect(page.locator('.rounded-xl').filter({ has: page.getByRole('link', { name: /Reifen vorbereiten/ }) })).toContainText('2 / 3 offen')
    await attach(page, testInfo, 'tyre-prepare-dashboard-tile-updated-de-1280')
  })

  test('Scenario 2: TECH opens the list from the mechanic shell and ticks a row', async ({ page }, testInfo) => {
    await enableFlag(page, 'TECH')
    await mockBootstrap(page)
    const state = await mockPrepareApi(page, seedItems())
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/mechanic/queue')
    await page.getByRole('link', { name: 'Reifen' }).click()
    await expect(page).toHaveURL(/\/workshop\/tyre-storage\/prepare$/)

    // AUT-2612: the page has a side margin like the other mechanic pages.
    const heading = await page.getByRole('heading', { name: 'Reifen vorbereiten' }).boundingBox()
    expect(heading?.x).toBeGreaterThanOrEqual(12)
    await expect(page.getByLabel('Sortierung')).toBeVisible()
    await page.getByTestId('prepare-row-order-A:set-A').getByRole('button', { name: 'Bereitstellen' }).click()

    await expect(page.getByTestId('prepare-row-order-A:set-A').getByRole('button', { name: 'Zurücknehmen' })).toBeVisible()
    expect(state.puts).toBe(1)
    await attach(page, testInfo, 'tyre-prepare-tech-ticked-de-375')

    // The print link works for TECH too (it opens in a new tab; the mocks live on this page, so follow its href here).
    const href = await page.getByRole('link', { name: 'Drucken' }).getAttribute('href')
    await page.goto(href ?? '')
    await expect(page.getByTestId('prepare-print-box')).toHaveCount(3)
  })
})

test.describe('Reifen vorbereiten: Zurück ins Regal (AUT-4198)', () => {
  test('WHEN a prepared appointment was cancelled THEN it leads the list until "Erledigt" at 375px', async ({ page }, testInfo) => {
    await enableFlag(page, 'TECH')
    await mockBootstrap(page)
    let returns = [
      {
        tyreSetId: 'set-back',
        workshopOrderId: 'order-back',
        orderNumber: 'WA-BACK',
        plate: 'W-BACK',
        setLabel: 'Sommer 225/45 R17',
        locationCode: 'RL-A',
        binLabel: 'P-01',
        preparedAt: '2026-12-06T10:00:00.000Z',
        reason: 'CANCELLED',
      },
    ]
    await page.route('**/api/tyre-sets/prepare*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ targetDate: TARGET_DATE, leadWorkingDays: 1, state: 'OK', items: seedItems(), returns }),
      }),
    )
    await page.route('**/api/tyre-sets/set-back/preparations**', (route) => {
      returns = []
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ tyreSetId: 'set-back', workshopOrderId: 'order-back', prepared: false, preparedAt: null }),
      })
    })
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/tyre-storage/prepare')

    const section = page.getByTestId('prepare-returns')
    await expect(section.getByRole('heading', { name: 'Zurück ins Regal (1)' })).toBeVisible()
    const done = section.getByRole('button', { name: 'Erledigt' })
    await expect.poll(async () => Math.round((await done.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await expectNoOverflow(page)
    await attach(page, testInfo, 'aut-4198-back-to-rack-de-375')

    await done.click()
    await expect(section).toHaveCount(0)
    await expect(page.getByText('Zurückgestellt')).toBeVisible()
  })
})

test.describe('Reifen vorbereiten: Reifengröße (AUT-4202)', () => {
  test('WHEN three sets are printed THEN each row names TS number and size and the sheet fits A4', async ({ page }, testInfo) => {
    const flowErrors = collectFlowErrors(page)
    await enableFlag(page)
    await mockBootstrap(page)
    const [first, second, third] = seedItems()
    await mockPrepareApi(page, [
      { ...first, setNumber: 'TS-000036' },
      { ...second, setNumber: 'TS-000037', sizes: ['225/45 R17', '255/40 R17'] },
      { ...third, setNumber: 'TS-000038' },
    ])
    // A4 portrait in CSS pixels.
    await page.setViewportSize({ width: 794, height: 1123 })
    await page.goto('/workshop/tyre-storage/prepare/print?date=2026-12-07')
    await page.emulateMedia({ media: 'print' })

    await expect(page.getByTestId('prepare-set-identity')).toHaveText([
      'TS-000037 · 225/45 R17 / 255/40 R17',
      'TS-000038 · 205/55 R16',
      'TS-000036 · 205/55 R16',
    ])
    const sheet = page.locator('#prepare-print-sheet')
    expect(await sheet.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(false)
    await attach(page, testInfo, 'aut-4202-print-sizes-a4-de-794')
    expect(flowErrors.filter((entry) => entry.startsWith('pageerror') || entry.includes('/api/tyre'))).toEqual([])
  })
})

/** Two winter sets for one car; assigning one leaves only that one, as the server answers it (AUT-4162). */
function twoWinterSets(): Item[] {
  const shared = { workshopOrderId: 'order-A', orderNumber: 'WA-A', plate: 'W-A', needsSetChoice: true, setSource: 'SEASON' as const }
  return [
    makeItem('A', { ...shared, tyreSetId: 'set-old', setLabel: 'Winter alt', binLabel: 'F1' }),
    makeItem('A', { ...shared, tyreSetId: 'set-new', setLabel: 'Winter neu', binLabel: 'F2' }),
  ]
}

async function mockAssign(page: Page, state: { items: Item[] }, failWith?: string) {
  const writes: string[] = []
  await page.route('**/api/tyre-outbound-assignments/orders/*', async (route) => {
    if (failWith) {
      return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ statusCode: 409, code: failWith }) })
    }
    const { tyreSetId } = route.request().postDataJSON() as { tyreSetId: string }
    writes.push(tyreSetId)
    state.items = state.items
      .filter((entry) => entry.tyreSetId === tyreSetId)
      .map((entry) => ({ ...entry, needsSetChoice: false, setSource: 'ASSIGNED' as const }))
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ workshopOrderId: 'order-A', state: 'ASSIGNED', pickable: true, set: null, competingOrders: [] }) })
  })
  return writes
}

test.describe('Reifen vorbereiten: zugeordneter Satz (AUT-4162)', () => {
  for (const [width, height] of [[1280, 800], [375, 812]] as const) {
    test(`WHEN two sets fit and none is assigned THEN both say Satz klären and choosing one leaves only it at ${width}px`, async ({ page }, testInfo) => {
      const flowErrors = collectFlowErrors(page)
      await enableFlag(page)
      await mockBootstrap(page)
      const state = await mockPrepareApi(page, twoWinterSets())
      const writes = await mockAssign(page, state)
      await page.setViewportSize({ width, height })
      await page.goto('/workshop/tyre-storage/prepare')

      await expect(page.getByText('Satz klären')).toHaveCount(2)
      const choose = page.getByTestId('prepare-row-order-A:set-new').getByRole('button', { name: 'Diesen Satz wählen' })
      expect((await choose.boundingBox())?.height).toBeGreaterThanOrEqual(43.5)
      await expectNoOverflow(page)
      await attach(page, testInfo, `aut-4162-prepare-clarify-de-${width}`)

      await choose.click()
      await expect(page.getByText('Satz zugeordnet')).toBeVisible()
      await expect(page.locator('li[data-testid^="prepare-row-"]')).toHaveCount(1)
      await expect(page.getByText('Winter neu')).toBeVisible()
      await expect(page.getByText('Satz klären')).toHaveCount(0)
      expect(writes).toEqual(['set-new'])
      await attach(page, testInfo, `aut-4162-prepare-assigned-only-de-${width}`)
      // Page errors and tyre endpoints of this flow; other shell requests have no backend in this project.
      expect(flowErrors.filter((entry) => entry.startsWith('pageerror') || entry.includes('/api/tyre'))).toEqual([])
    })
  }

  test('WHEN the list is printed THEN an open choice is marked and an assigned set stands alone', async ({ page }, testInfo) => {
    await enableFlag(page)
    await mockBootstrap(page)
    const state = await mockPrepareApi(page, twoWinterSets())
    await page.goto('/workshop/tyre-storage/prepare/print?date=2026-12-07')
    await expect(page.getByText('Satz klären')).toHaveCount(2)
    await attach(page, testInfo, 'aut-4162-print-clarify-de-1280')

    state.items = [{ ...twoWinterSets()[1], needsSetChoice: false, setSource: 'ASSIGNED' }]
    await page.reload()
    await expect(page.getByTestId('prepare-print-box')).toHaveCount(1)
    await expect(page.getByText('Winter neu')).toBeVisible()
    await expect(page.getByText('Winter alt')).toHaveCount(0)
    await attach(page, testInfo, 'aut-4162-print-assigned-only-de-1280')
  })

  test('WHEN a technician opens the list THEN the mark shows without the choice', async ({ page }, testInfo) => {
    await enableFlag(page, 'TECH')
    await mockBootstrap(page)
    await mockPrepareApi(page, twoWinterSets())
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/workshop/tyre-storage/prepare')
    await expect(page.getByText('Satz klären')).toHaveCount(2)
    await expect(page.getByRole('button', { name: 'Diesen Satz wählen' })).toHaveCount(0)
    await attach(page, testInfo, 'aut-4162-prepare-clarify-tech-de-375')
  })

  test('WHEN the choice is made from Cmd+K THEN the selected row is assigned', async ({ page }, testInfo) => {
    await enableFlag(page)
    await mockBootstrap(page)
    const state = await mockPrepareApi(page, twoWinterSets())
    const writes = await mockAssign(page, state)
    await page.goto('/workshop/tyre-storage/prepare')
    await page.getByTestId('prepare-row-order-A:set-old').getByRole('link', { name: 'WA-A' }).focus()
    await page.keyboard.press('Control+k')
    const option = page.getByRole('option', { name: /Diesen Satz wählen/ })
    await expect(option).toBeVisible()
    await attach(page, testInfo, 'aut-4162-prepare-cmdk-choose-de-1280')
    await option.click()
    await expect.poll(() => writes).toEqual(['set-old'])
  })

  test('WHEN assigning fails THEN the reason is shown and both sets stay', async ({ page }, testInfo) => {
    await enableFlag(page)
    await mockBootstrap(page)
    const state = await mockPrepareApi(page, twoWinterSets())
    await mockAssign(page, state, 'TYRE_SET_STATE_CHANGED')
    await page.goto('/workshop/tyre-storage/prepare')
    await page.getByTestId('prepare-row-order-A:set-new').getByRole('button', { name: 'Diesen Satz wählen' }).click()
    await expect(page.getByText(deErrors.codes.TYRE_SET_STATE_CHANGED)).toBeVisible()
    await expect(page.getByText('Satz klären')).toHaveCount(2)
    await attach(page, testInfo, 'aut-4162-prepare-assign-failed-de-1280')
  })
})
