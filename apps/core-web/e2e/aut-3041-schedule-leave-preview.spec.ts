import { test, expect } from '@playwright/test'
import { openSchedule, standard } from './fixtures/hr-work-schedule'

/** AUT-3041: a new schedule version shows the open leave before and after, before it is saved. */
const preview = (applies: boolean) => ({
  applies,
  blocked: !applies,
  remainingBeforeMinutes: 12000,
  remainingAfterMinutes: applies ? 5647 : 12000,
  averageBeforeMinutes: 510,
  averageAfterMinutes: 240,
})

for (const width of [375, 1280]) {
  test.describe(`AUT-3041 leave preview (${width}px)`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('WHEN a new version is dated today THEN the preview shows the same days before and after', async ({ page }, testInfo) => {
      const problems = await openSchedule(page, standard, width)
      let requestBody: { days: Array<{ weekday: number; startTime: string | null; endTime: string | null; breakMinutes: number }> } | null = null
      await page.route(/\/api\/hr\/employees\/[^/]+\/work-schedule\/leave-preview/, (route) => {
        requestBody = route.request().postDataJSON() as typeof requestBody
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(preview(true)) })
      })
      await page.getByRole('button', { name: 'Neue Version' }).click()
      for (const day of ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag']) {
        await page.getByLabel(`${day} Beginn`, { exact: true }).fill('08:00')
        await page.getByLabel(`${day} Ende`, { exact: true }).fill('12:00')
        await page.getByLabel(`${day} Pausenminuten`, { exact: true }).fill('0')
      }
      await page.getByLabel('Gültig ab').fill('2026-12-20')
      const box = page.getByTestId('schedule-leave-preview')
      await expect(box).toContainText('Resturlaub bisher 23,5 Tage, neu 23,5 Tage')
      await expect(box).not.toContainText('Anspruch wird in Wochen geführt')
      await expect.poll(() => requestBody?.days.slice(0, 5).map((d) => [d.startTime, d.endTime, d.breakMinutes])).toEqual(
        Array.from({ length: 5 }, () => ['08:00', '12:00', 0]),
      )
      await box.scrollIntoViewIfNeeded()
      await testInfo.attach(`hr-schedule-leave-preview-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('WHEN a new version starts in the future THEN the preview says to create it on the effective date', async ({ page }, testInfo) => {
      await openSchedule(page, standard, width)
      await page.route(/\/api\/hr\/employees\/[^/]+\/work-schedule\/leave-preview/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(preview(false)) }),
      )
      await page.getByRole('button', { name: 'Neue Version' }).click()
      await page.getByLabel('Gültig ab').fill('2027-09-01')
      const box = page.getByTestId('schedule-leave-preview')
      await expect(box).toContainText('Bei anderen Wochenstunden erst am Stichtag anlegen.')
      await box.scrollIntoViewIfNeeded()
      await testInfo.attach(`hr-schedule-leave-preview-future-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test('WHEN the preview request fails THEN a short unavailable note is shown', async ({ page }, testInfo) => {
      await openSchedule(page, standard, width)
      await page.route(/\/api\/hr\/employees\/[^/]+\/work-schedule\/leave-preview/, (route) =>
        route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"x"}' }),
      )
      await page.getByRole('button', { name: 'Neue Version' }).click()
      await page.getByLabel('Gültig ab').fill('2026-12-20')
      await expect(page.getByText('Vorschau nicht verfügbar')).toBeVisible()
      await testInfo.attach(`hr-schedule-leave-preview-error-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
