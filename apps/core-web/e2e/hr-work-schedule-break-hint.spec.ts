import { test, expect } from '@playwright/test'
import { openSchedule, standard } from './fixtures/hr-work-schedule'

/**
 * AUT-1396: the seeded work schedule is a standard full-time model; days > 6 h without a 30 min break show a hint.
 */
for (const width of [1280]) {

  test(`AUT-1396: WHEN the schedule is the standard full-time model THEN no break hint and the site is preset (${width}px)`, async ({ page }, testInfo) => {
    const problems = await openSchedule(page, standard, width)
    await expect(page.getByTestId('schedule-break-hint')).toHaveCount(0)
    await expect(page.locator('#schedule-site')).toHaveValue('site-1')
    await testInfo.attach(`hr-work-schedule-standard-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
}
