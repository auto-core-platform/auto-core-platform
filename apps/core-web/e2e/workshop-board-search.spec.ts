import { test, expect, type Page } from '@playwright/test'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'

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

async function openBoard(page: Page, path = '/workshop/board') {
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
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/board/active'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: ORDERS }) }),
  )
  await new AutoCorePage(page, DE_WORKSHOP.board.title).navigate(path)
  await expect(page.getByTestId('workshop-order-card-o4')).toBeVisible()
  return errors
}

const card = (page: Page, id: string) => page.getByTestId(`board-card-match-${id}`)

test.describe('Workshop board search', () => {
  async function expectOnlyClioHighlighted(page: Page) {
    await expect(card(page, 'o4')).toHaveAttribute('data-search-match', 'true')
    await expect(card(page, 'o1')).toHaveAttribute('data-search-match', 'false')
    await expect(card(page, 'o7')).toHaveAttribute('data-search-match', 'false')
    await expect(page).toHaveURL(/[?&]q=/)
  }

  const queries = [
    { query: 'W-90UA', name: 'board-search-plate-dash-de-1280' },
    { query: 'W 90 UA', name: 'board-search-plate-spaces-de-1280' },
    { query: 'Pichler', name: 'board-search-customer-de-1280' },
    { query: '0004', name: 'board-search-order-number-de-1280' },
  ]
  for (const { query, name } of queries) {
    test(`WHEN "${query}" is typed THEN only WO-2026-0004 is highlighted`, async ({ page }, testInfo) => {
      const errors = await openBoard(page)
      await page.getByRole('searchbox', { name: search.label }).fill(query)
      await expectOnlyClioHighlighted(page)
      expect(errors).toEqual([])
      await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('WHEN "w90ua" is typed THEN only WO-2026-0004 is highlighted', async ({ page }, testInfo) => {
    const errors = await openBoard(page)
    await page.getByRole('searchbox', { name: search.label }).fill('w90ua')
    await expectOnlyClioHighlighted(page)
    await expect(page.getByTestId('board-search-result')).toHaveText('1 Treffer')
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
    await expect(card(page, 'o7')).toHaveAttribute('data-search-match', 'false')
    await page.getByRole('button', { name: search.partsWaiting }).click()
    await page.getByRole('button', { name: search.overdue }).click()
    await expect(card(page, 'o7')).toHaveAttribute('data-search-match', 'true')
    await expect(card(page, 'o4')).toHaveAttribute('data-search-match', 'false')
    await testInfo.attach('board-filter-overdue-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN nothing matches THEN "Keine Treffer" shows and Zurücksetzen resets (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = await openBoard(page)
    await page.getByRole('searchbox', { name: search.label }).fill('zzzz')
    await expect(page.getByTestId('board-search-result')).toHaveText(search.noMatches)
    await expectNoPageScroll(page)
    await testInfo.attach('board-search-no-matches-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    const clear = page.getByRole('button', { name: search.clear })
    expect((await clear.boundingBox())?.height).toBeGreaterThanOrEqual(44)
    await clear.click()
    await expect(page.getByRole('searchbox', { name: search.label })).toHaveValue('')
    await expect(card(page, 'o1')).not.toHaveAttribute('data-search-match')
    expect(errors).toEqual([])
  })
})
