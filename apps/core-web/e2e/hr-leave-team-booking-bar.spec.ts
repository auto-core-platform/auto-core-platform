import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { OTHER_ID, mockHrLeave, trackErrors } from './fixtures/hr-leave'

/** AUT-1281: a multi-day booking in the team month grid is one bar with one readable label. */
test('AUT-1281: WHEN the team month shows a multi-day booking THEN one readable label spans the bar (1280px)', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const state = { cancelled: false, cancelStatus: 200, from: '' }
  await mockHrLeave(page, state, 'team')
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')

  const label = page.getByTestId(new RegExp(`^leave-bar-label-${OTHER_ID}-`))
  await expect(label).toHaveCount(1)
  await label.scrollIntoViewIfNeeded()
  await expect(label).toHaveText('Gebucht')
  const fits = await label.evaluate((el) => el.scrollWidth <= el.clientWidth)
  expect(fits).toBe(true)
  const bars = page.locator(`[data-booking-bar="true"][data-testid^="leave-cell-${OTHER_ID}-"]`)
  expect(await bars.count()).toBeGreaterThanOrEqual(2)
  const docOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(docOverflow).toBe(true)
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-team-booking-bar-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})
