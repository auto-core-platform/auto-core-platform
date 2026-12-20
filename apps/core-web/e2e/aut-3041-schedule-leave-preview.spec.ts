import { test, expect } from '@playwright/test'
import { openSchedule, standard } from './fixtures/hr-work-schedule'

/** AUT-3041: a new schedule version shows the open leave before and after, before it is saved. */
const preview = (applies: boolean) => ({
  applies,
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
      await page.route(/\/api\/hr\/employees\/[^/]+\/work-schedule\/leave-preview/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(preview(true)) }),
      )
      await page.getByRole('button', { name: 'Neue Version' }).click()
      await page.getByLabel('Gültig ab').fill('2026-12-20')
      const box = page.getByTestId('schedule-leave-preview')
      await expect(box).toContainText('Resturlaub bisher 23,5 Tage, neu 23,5 Tage')
      await expect(box).toContainText('Anspruch wird in Wochen geführt')
      await box.scrollIntoViewIfNeeded()
      await testInfo.attach(`hr-schedule-leave-preview-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })

    test('WHEN a new version starts in the future THEN the preview says nothing is converted yet', async ({ page }, testInfo) => {
      await openSchedule(page, standard, width)
      await page.route(/\/api\/hr\/employees\/[^/]+\/work-schedule\/leave-preview/, (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(preview(false)) }),
      )
      await page.getByRole('button', { name: 'Neue Version' }).click()
      await page.getByLabel('Gültig ab').fill('2027-09-01')
      const box = page.getByTestId('schedule-leave-preview')
      await expect(box).toContainText('Gilt erst ab dem Stichtag')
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
