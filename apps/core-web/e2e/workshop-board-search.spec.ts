import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import { formatLocalDateInZone } from '../src/lib/format/timezone'
import { createMockListResponse } from './utils/mock-factories'

const search = DE_WORKSHOP.board.search

function order(id: string, orderNumber: string, lastName: string, plate: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    orderNumber,
    status: 'INTAKE',
    customer: { id: `c-${id}`, type: 'PRIVATE', firstName: 'Anna', lastName, companyName: null },
    vehicle: { id: `v-${id}`, make: 'Renault', model: 'Clio', year: 2021, plate },
    mechanicId: 'mech-1',
    bayId: null,
    stagingLocationId: null,
    partsStatus: 'NO_PARTS',
    tasks: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...extra,
  }
}

const ORDERS = [
  order('o1', 'WO-2026-0001', 'Mustermann', 'W-12345AB'),
  order('o4', 'WO-2026-0004', 'Pichler', 'W-90UA', { partsStatus: 'WAITING' }),
  order('o7', 'WO-2026-0007', 'Huber', 'S-77XY', {
    scheduledStartAt: '2020-01-01T08:00:00.000Z',
    scheduledEndAt: '2020-01-01T10:00:00.000Z',
  }),
]

const COMPLETED = ['W-911PS', 'G-500AA'].map((plate, index) => ({
  id: `d${index + 1}`,
  orderNumber: `WO-2026-001${index + 1}`,
  customer: { id: `c-d${index}`, type: 'PRIVATE', firstName: 'Eva', lastName: 'Gruber', companyName: null },
  vehicle: { id: `v-d${index}`, make: 'VW', model: 'Golf', year: 2020, plate },
  completedAt: new Date().toISOString(),
}))

/** The day after tomorrow: never on today's board, whenever the test runs. */
const LATER = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000)
const LATER_DAY = formatLocalDateInZone(LATER, 'Europe/Vienna')
const LATER_ORDER = order('o9', 'WO-2026-0009', 'Berger', 'W-10111T', {
  status: 'SCHEDULED',
  scheduledStartAt: LATER.toISOString(),
})

const PARTS_ORDERS = [
  order('p1', 'WO-2026-0004', 'Pichler', 'W-90UA', { partsStatus: 'WAITING' }),
  order('p2', 'WO-2026-0075', 'Huber', 'S-77XY', {
    partsStatus: 'READY',
    tasks: [
      {
        id: 't-p2',
        title: 'Bremsen',
        status: 'PAUSED',
        pauseReason: 'WAITING_PARTS',
        mechanicId: 'mech-1',
        lineItems: [],
      },
    ],
  }),
  order('p3', 'WO-2026-0071', 'Wagner', 'L-5CD', { partsStatus: 'SHORTAGE' }),
  order('p4', 'WO-2026-0001', 'Mustermann', 'W-12345AB', { partsStatus: 'READY' }),
]

async function openBoard(page: Page, path = '/workshop/board', orders = ORDERS) {
  const errors = trackErrors(page)
  for (const url of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(url), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/resources'), (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        mechanics: [{ id: 'mech-1', name: 'Alex Novak', role: 'MECHANIC', isActive: true, sortOrder: 1 }],
        bays: [{ id: 'bay-1', name: 'Bay 01', isActive: true, sortOrder: 1 }],
      }),
    }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) => {
    const onLaterDay = new URL(route.request().url()).searchParams.get('date') === LATER_DAY
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: onLaterDay ? [...orders, LATER_ORDER] : orders, completed: COMPLETED }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => {
    const wanted = (new URL(route.request().url()).searchParams.get('search') ?? '').toLowerCase()
    const hit = {
      order_number: LATER_ORDER.orderNumber,
      scheduled_start_at: LATER_ORDER.scheduledStartAt,
      customer: { first_name: 'Anna', last_name: 'Berger', company_name: null },
      vehicle: { plate: LATER_ORDER.vehicle.plate },
    }
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(createMockListResponse(wanted === 'w-10111t' ? [hit] : [])),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/capped-count'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ count: 0, isCapped: false }) }),
  )
  await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate(path)
  await expect(page.getByTestId(`workshop-order-card-${orders[0].id}`)).toBeVisible()
  return errors
}

const card = (page: Page, id: string) => page.getByTestId(`board-card-match-${id}`)

test.describe('Workshop board search', () => {
  async function expectOnlyClioHighlighted(page: Page) {
    await expect(card(page, 'o4')).toHaveAttribute('data-search-match', 'true')
    await expect(card(page, 'o1')).toHaveCount(0)
    await expect(card(page, 'o7')).toHaveCount(0)
    await expect(page).toHaveURL(/[?&]q=/)
  }

  test('WHEN "w90ua" is typed THEN only WO-2026-0004 stays and the other cards are gone', async ({ page }, testInfo) => {
    const errors = await openBoard(page)
    await page.getByRole('searchbox', { name: search.label }).fill('w90ua')
    await expectOnlyClioHighlighted(page)
    await expect(page.getByTestId('board-search-result')).toHaveText('1 Treffer')
    // The column header counts what is shown, not the hidden cards.
    await expect(page.getByTestId('board-column-mech-1').getByTestId('board-lane-count')).toHaveText('1')
    expect(errors).toEqual([])
    await testInfo.attach('board-search-w90ua-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the page is reloaded or navigated back THEN search and view are kept', async ({ page }, testInfo) => {
    const errors = await openBoard(page)
    await page.getByRole('searchbox', { name: search.label }).fill('Pichler')
    await page.getByRole('radio', { name: DE_WORKSHOP.board.viewMode.byBay }).click()
    await expect(page).toHaveURL(/view=bay/)
    await expect(page).toHaveURL(/q=Pichler/)

    await page.reload()
    await expect(page.getByTestId('board-column-bay-1')).toBeVisible()
    await expect(page.getByRole('searchbox', { name: search.label })).toHaveValue('Pichler')
    await expect(card(page, 'o4')).toHaveAttribute('data-search-match', 'true')
    await testInfo.attach('board-search-reload-bay-de-1280', { body: await page.screenshot(), contentType: 'image/png' })

    await page.goBack()
    await expect(page).toHaveURL(/view=mechanic/)
    await expect(page.getByRole('searchbox', { name: search.label })).toHaveValue('Pichler')
    await expect(page.getByTestId('board-column-mech-1')).toBeVisible()
    expect(errors).toEqual([])
  })

  test('WHEN parts waiting or overdue is pressed THEN only matching cards stay highlighted', async ({ page }, testInfo) => {
    const errors = await openBoard(page)
    await page.getByRole('button', { name: search.partsWaiting }).click()
    await expect(card(page, 'o4')).toHaveAttribute('data-search-match', 'true')
    await expect(card(page, 'o7')).toHaveCount(0)
    await page.getByRole('button', { name: search.partsWaiting }).click()
    await page.getByRole('button', { name: search.overdue }).click()
    await expect(card(page, 'o7')).toHaveAttribute('data-search-match', 'true')
    await expect(card(page, 'o4')).toHaveCount(0)
    await testInfo.attach('board-filter-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN nothing matches THEN "Keine Treffer" shows and Zurücksetzen resets (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openBoard(page)
    await page.getByRole('searchbox', { name: search.label }).fill('zzzz')
    await expect(page.getByTestId('board-search-result')).toHaveText(search.noMatches)
    // Anti-criterion: no card is merely dimmed, none is left in the DOM.
    await expect(page.locator('[data-search-match="false"]')).toHaveCount(0)
    for (const id of ['o1', 'o4', 'o7']) await expect(card(page, id)).toHaveCount(0)
    const lane = page.getByTestId('board-column-mech-1')
    await expect(lane.getByTestId('board-lane-count')).toHaveText('0')
    await expect(lane).toContainText(DE_WORKSHOP.board.emptyColumn)
    await expectNoPageScroll(page)
    await testInfo.attach('board-search-no-matches-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    const clear = page.getByRole('button', { name: search.clear })
    expect((await clear.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await clear.click()
    await expect(page.getByRole('searchbox', { name: search.label })).toHaveValue('')
    await expect(card(page, 'o1')).toBeVisible()
    await expect(card(page, 'o1')).not.toHaveAttribute('data-search-match')
    expect(errors).toEqual([])
  })

  async function expectCardsInOrder(page: Page, column: string, ids: string[]) {
    const cards = page.getByTestId(column).getByTestId(/^workshop-order-card-/)
    await expect(cards).toHaveCount(ids.length)
    for (const [index, id] of ids.entries()) {
      await expect(cards.nth(index)).toHaveAttribute('data-testid', `workshop-order-card-${id}`)
    }
  }

  /** The filter keeps all three parts cases and drops the ready order. */
  async function expectPartsMatches(page: Page) {
    await expect(card(page, 'p4')).toHaveCount(0)
    await expect(page.getByTestId('board-search-result')).toHaveText('3 Treffer')
  }

  // Tall viewports and lane screenshots: the evidence has to show the count and all three cards.
  for (const width of [1280, 375]) {
    test(`WHEN parts waiting is on THEN all three cases show, missing first (${width}px)`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 1600 })
      const errors = await openBoard(page, '/workshop/board?view=mechanic', PARTS_ORDERS)
      await page.getByRole('button', { name: search.partsWaiting }).click()
      // Missing parts first, then paused for parts, then not picked.
      await expectCardsInOrder(page, 'board-column-mech-1', ['p3', 'p2', 'p1'])
      await expectPartsMatches(page)
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`board-filter-parts-waiting-de-${width}`, {
        body: await page.getByTestId('board-column-mech-1').screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN the status view is filtered THEN "Wartet" holds missing and paused parts, unpicked stay in intake', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1920, height: 1200 })
    const errors = await openBoard(page, '/workshop/board?view=status&parts=waiting', PARTS_ORDERS)
    await expectCardsInOrder(page, 'board-column-waiting', ['p3', 'p2'])
    await expectCardsInOrder(page, 'board-column-intake', ['p1'])
    await expectPartsMatches(page)
    await expect(page.getByTestId('board-column-waiting').getByTestId('board-lane-count')).toHaveText('2')
    expect(errors).toEqual([])
    await testInfo.attach('board-status-parts-waiting-de-1920', {
      body: await page.getByTestId('board-column-waiting').screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  })

  test('WHEN all parts are ready THEN the parts filter says "Keine Treffer"', async ({ page }, testInfo) => {
    const ready = [order('p4', 'WO-2026-0001', 'Mustermann', 'W-12345AB', { partsStatus: 'READY' })]
    const errors = await openBoard(page, '/workshop/board?view=mechanic', ready)
    await page.getByRole('button', { name: search.partsWaiting }).click()
    await expect(page.getByTestId('board-search-result')).toHaveText(search.noMatches)
    await expect(card(page, 'p4')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('board-filter-parts-waiting-empty-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  for (const width of [375, 1280]) {
    test(`WHEN a finished car is searched THEN it stays as ready and the others are hidden (${width}px)`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width, height: 900 })
      const errors = await openBoard(page)
      await page.getByRole('searchbox', { name: search.label }).fill('W-911PS')
      await expect(page.getByTestId('board-search-result')).toHaveText(`1 Treffer · ${search.ready}`)
      await expect(page.getByTestId('board-completed-card-d2')).toHaveCount(0)
      await expect(page.getByTestId('board-completed-count')).toHaveText('1')
      const found = page.getByTestId('board-completed-card-d1')
      await found.scrollIntoViewIfNeeded()
      await expect(found).toBeInViewport()
      await expectNoPageScroll(page)
      expect(errors).toEqual([])
      await testInfo.attach(`board-search-ready-car-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  test('WHEN a car planned in two days is searched THEN the board links to that day (375px)', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openBoard(page)
    await page.getByRole('searchbox', { name: search.label }).fill('W-10111T')
    await expect(page.getByTestId('board-search-result')).toHaveText(search.noMatches)
    const label = search.plannedOn.replace('{{date}}', `${LATER_DAY.slice(8, 10)}.${LATER_DAY.slice(5, 7)}.`)
    const planned = page.getByRole('link', { name: label })
    const all = page.getByRole('link', { name: search.searchAll })
    for (const link of [planned, all]) {
      expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    }
    await expectNoPageScroll(page)
    await testInfo.attach('board-search-later-day-link-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await planned.click()
    await expect(page).toHaveURL(new RegExp(`date=${LATER_DAY}`))
    await expect(page.getByTestId('board-search-result')).toHaveText('1 Treffer')
    await expect(card(page, 'o9')).toHaveAttribute('data-search-match', 'true')
    expect(errors).toEqual([])
    await testInfo.attach('board-search-later-day-open-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('WHEN nothing matches anywhere on the board THEN all orders can be searched', async ({ page }, testInfo) => {
    const errors = await openBoard(page)
    await page.getByRole('searchbox', { name: search.label }).fill('zzzz')
    const all = page.getByRole('link', { name: search.searchAll })
    await expect(all).toBeVisible()
    await testInfo.attach('board-search-all-orders-link-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    const listRequest = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return url.pathname === '/api/workshop/orders' && url.searchParams.get('search') === 'zzzz'
    })
    await all.click()
    await expect(page).toHaveURL(/\/workshop\/orders\?.*search=zzzz/)
    // "All orders" includes finished, invoiced and cancelled ones: the list asks for no status.
    expect(new URL((await listRequest).url()).searchParams.get('statuses')).toBeNull()
    await expect(page.getByTestId('workshop-order-quick-filter-all')).toHaveAttribute('aria-pressed', 'true')
    expect(errors).toEqual([])
  })

  test('WHEN each counted button is pressed THEN its number equals the hits and an order opened from it leads back (375px)', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const now = new Date()
    // One fixed clock, so "today" and "start missed" cannot drift during the run.
    await page.clock.setFixedTime(now)
    const orders = [
      order('due', 'WO-2026-0031', 'Berger', 'W-1AA', { status: 'SCHEDULED', pickupPromisedAt: now.toISOString() }),
      order('late', 'WO-2026-0032', 'Huber', 'W-2BB', {
        scheduledStartAt: new Date(now.getTime() - 60 * 60 * 1000).toISOString(),
      }),
      order('parts', 'WO-2026-0033', 'Pichler', 'W-3CC', { partsStatus: 'SHORTAGE' }),
      order('customer', 'WO-2026-0034', 'Wagner', 'W-4DD', { estimateState: 'PENDING', mechanicId: null }),
    ]
    const errors = await openBoard(page, '/workshop/board?view=bay', orders)
    const toggle = (label: string) => page.getByRole('button', { name: new RegExp(`^${label} \\d+$`) })
    const filters = [
      [search.dueToday, 'due', /due=today/],
      [search.overdue, 'late', /overdue=1/],
      [search.partsWaiting, 'parts', /parts=waiting/],
      [search.customerWaiting, 'customer', /customer=waiting/],
    ] as const
    for (const [label, id, param] of filters) {
      await expect(toggle(label)).toHaveText(`${label} 1`)
      await expect.poll(async () => Math.round((await toggle(label).boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
      await toggle(label).click()
      await expect(page).toHaveURL(param)
      await expect(page.getByTestId('board-search-result')).toHaveText('1 Treffer')
      await expect(card(page, id)).toBeVisible()
      await toggle(label).click()
      await expect(page).not.toHaveURL(param)
    }

    await page.getByRole('combobox', { name: search.mechanic }).click()
    await page.getByRole('option', { name: 'Alex Novak' }).click()
    await expect(page).toHaveURL(/mechanic=mech-1/)
    await expect(page.getByTestId('board-search-result')).toHaveText('3 Treffer')
    await expect(card(page, 'customer')).toHaveCount(0)
    await toggle(search.partsWaiting).click()
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await testInfo.attach('board-filter-counts-mechanic-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    const filtered = page.url()
    await page.getByTestId('workshop-order-card-parts').getByRole('link').first().click()
    await expect(page).toHaveURL(/\/workshop\/orders\/parts/)
    await page.goBack()
    await expect(page).toHaveURL(filtered)
    await expect(toggle(search.partsWaiting)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('board-search-result')).toHaveText('1 Treffer')
  })
})
