import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { isoDaysFromNow, mockHrLeave, trackErrors } from './fixtures/hr-leave'

/** AUT-1428: the "Mein Urlaub" search matches the displayed values (status text, de-AT date), not enum or ISO values. */
const section = (page: Page) => page.locator('section[aria-labelledby=my-leave-heading]')
/** Start date as shown in the row (visible at 375px, where only the date range and days are rendered). */
const shownStart = () => isoDaysFromNow(14).split('-').reverse().join('.')
const search = (page: Page) => section(page).getByPlaceholder('Urlaub suchen…')

async function open(page: Page, status?: string) {
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '', status }, 'own')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await expect(section(page)).toContainText(shownStart())
  return errors
}

for (const width of [375, 1280]) {
  test(`AUT-1428: WHEN searching for the displayed status or date THEN the booking is found (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const errors = await open(page)
    const [year, month, day] = isoDaysFromNow(14).split('-')
    for (const term of ['Gebucht', `${day}.${month}.`, `${month}.${year}`]) {
      await search(page).fill(term)
      await expect(section(page)).toContainText(shownStart())
    }
    await testInfo.attach(`hr-leave-search-displayed-found-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

    await search(page).fill('BOOKED')
    await expect(section(page)).toContainText('Keine Treffer für „BOOKED“')
    await expect(section(page)).not.toContainText(shownStart())
    await testInfo.attach(`hr-leave-search-enum-no-match-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

test('AUT-1428: WHEN searching "Storniert" THEN a cancelled booking is found', async ({ page }, testInfo) => {
  const errors = await open(page, 'CANCELLED')
  await search(page).fill('Storniert')
  await expect(section(page)).toContainText(shownStart())
  await testInfo.attach('hr-leave-search-storniert-found-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
