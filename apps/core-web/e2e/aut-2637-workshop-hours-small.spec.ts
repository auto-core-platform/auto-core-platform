import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockFinanceSettings } from './utils/mock-factories'

/** AUT-2637: holiday edit from the row menu (no second entry) and the timezone as a select with "Andere…". */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type Holiday = {
  id: string
  name: string
  observedOn: string
  repeatsAnnually: boolean
  isClosed: boolean
  source: string
}

async function mockHours(page: Page, timezone: string, holidays: Holiday[]) {
  const patches: unknown[] = []
  const posts: unknown[] = []
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) => route.fulfill(json(createMockFinanceSettings())))
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(
      json({
        timezone,
        slotMinutes: 30,
        holidayCountryIso: 'AT',
        holidaySubdivisionCode: null,
        openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
          weekday,
          isClosed: weekday === 7,
          openTime: '07:30',
          closeTime: '17:00',
          breakStart: null,
          breakEnd: null,
        })),
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/impact'), (route) => route.fulfill(json({ total: 0, conflicts: [] })))
  await page.route(/\/api\/workshop\/holidays\/[^/?]+$/, (route) => {
    if (route.request().method() !== 'PATCH') return route.fallback()
    const body = route.request().postDataJSON() as Partial<Holiday>
    patches.push(body)
    Object.assign(holidays[0], body)
    return route.fulfill(json(holidays[0]))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => {
    if (route.request().method() === 'POST') {
      posts.push(route.request().postDataJSON())
      return route.fulfill(json({}, 201))
    }
    return route.fulfill(json({ data: holidays }))
  })
  return { patches, posts }
}

for (const width of [1280]) {
  test(`AUT-2637: WHEN a holiday is edited from the row menu THEN the list shows the new name without a second entry (${width}px)`, async ({ page }, testInfo) => {
    const holidays: Holiday[] = [
      { id: 'h-1', name: 'Heiligabend', observedOn: '2026-12-24', repeatsAnnually: false, isClosed: true, source: 'MANUAL' },
    ]
    const { patches, posts } = await mockHours(page, 'Europe/Vienna', holidays)
    await page.clock.setFixedTime(new Date('2026-12-07T10:00:00.000Z'))
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings/hours')

    await page.getByRole('row', { name: /Heiligabend/ }).click({ button: 'right' })
    await page.getByRole('button', { name: 'Bearbeiten', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Name', { exact: true })).toHaveValue('Heiligabend')
    await dialog.getByLabel('Name', { exact: true }).fill('Heiligabend (Betriebsruhe)')
    await dialog.getByRole('button', { name: 'Speichern', exact: true }).click()

    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toMatchObject({ name: 'Heiligabend (Betriebsruhe)' })
    expect(posts).toHaveLength(0)
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(page.getByRole('row', { name: /Heiligabend \(Betriebsruhe\)/ })).toHaveCount(1)
    await expect(page.getByRole('row', { name: /Heiligabend/ })).toHaveCount(1)
    await testInfo.attach(`holiday-edited-no-second-entry-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

for (const width of [1280, 375]) {
  test(`AUT-2637: WHEN the hours settings open THEN the timezone is a select showing "Wien (MEZ/MESZ)" (${width}px)`, async ({ page }, testInfo) => {
    await mockHours(page, 'Europe/Vienna', [])
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/settings/hours')

    const zone = page.getByRole('combobox', { name: 'Zeitzone' })
    await expect(zone).toContainText('Wien (MEZ/MESZ)')
    await expect(page.getByLabel('Andere Zeitzone')).toHaveCount(0)
    await testInfo.attach(`timezone-select-vienna-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

test('AUT-2637: WHEN the stored timezone is outside AT/DE/CH THEN "Andere…" keeps it selectable and editable', async ({ page }, testInfo) => {
  await mockHours(page, 'America/New_York', [])
  await page.setViewportSize({ width: 375, height: 900 })
  await page.goto('/settings/hours')

  await expect(page.getByRole('combobox', { name: 'Zeitzone' })).toContainText('Andere…')
  await expect(page.getByLabel('Andere Zeitzone')).toHaveValue('America/New_York')
  await testInfo.attach('timezone-other-kept-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
