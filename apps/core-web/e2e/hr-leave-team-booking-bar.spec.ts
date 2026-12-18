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
  await expect(label).toHaveText('Urlaub')
  const fits = await label.evaluate((el) => el.scrollWidth <= el.clientWidth)
  expect(fits).toBe(true)
  const bars = page.locator(`[data-booking-bar="true"][data-testid^="leave-cell-${OTHER_ID}-"]`)
  expect(await bars.count()).toBeGreaterThanOrEqual(2)
  const docOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  expect(docOverflow).toBe(true)
  expect(errors).toEqual([])
  await testInfo.attach('hr-leave-team-booking-bar-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
})

for (const [label, width, height] of [['tablet', 768, 1024], ['phone', 390, 844]] as const) {
  test(`AUT-1281: WHEN the team calendar with a multi-day booking opens on a ${label} THEN the week shows without sideways scrolling`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height })
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'team')
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const week = page.getByTestId('team-leave-week-view')
    await expect(week).toBeVisible()
    await expect(page.getByTestId('team-leave-month-grid')).toHaveCount(0)
    const booked = page.getByTestId(new RegExp(`^leave-cell-${OTHER_ID}-`))
    const previousWeek = page.getByRole('button', { name: 'Vorherige Woche' })
    while (!(await week.getByText('Urlaub').count()) && (await previousWeek.isEnabled())) {
      await previousWeek.click()
    }
    await expect(week.getByText('Urlaub').first()).toBeVisible()
    await expect(booked.first()).toBeVisible()

    expect(await week.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-team-booking-week-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

for (const width of [375, 390] as const) {
  test(`AUT-2698: WHEN the team week opens at ${width}px THEN a multi-day booking is one bar with one label and nothing is wider than its cell`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 844 })
    const state = { cancelled: false, cancelStatus: 200, from: '' }
    await mockHrLeave(page, state, 'team')
    const errors = trackErrors(page)
    await new AutoCorePage(page, '').navigate('/hr/leave')

    const week = page.getByTestId('team-leave-week-view')
    await expect(week).toBeVisible()
    const previousWeek = page.getByRole('button', { name: 'Vorherige Woche' })
    const labels = page.getByTestId(new RegExp(`^leave-bar-label-${OTHER_ID}-`))
    while (!(await labels.count()) && (await previousWeek.isEnabled())) await previousWeek.click()

    await expect(labels).toHaveCount(1)
    await expect(labels).toHaveText('Urlaub')
    await expect(week.getByText('Urlaub')).toHaveCount(1)
    expect(await page.locator(`[data-booking-bar="true"][data-testid^="leave-cell-${OTHER_ID}-"]`).count()).toBeGreaterThanOrEqual(2)

    await expect(page.locator(`[data-booking-bar="true"][data-testid^="leave-cell-${OTHER_ID}-"]:not([data-day-part="FULL"])`)).toHaveCount(0)
    await expect(page.locator('[data-testid^="leave-half-fill-"]')).toHaveCount(0)
    const wider = await week.locator(`[data-testid^="leave-cell-${OTHER_ID}-"]`).evaluateAll((cells) =>
      cells.filter((cell) => [...cell.children].some((child) => child.getAttribute('data-testid')?.startsWith('leave-bar-label') ? false : child.getBoundingClientRect().width > cell.getBoundingClientRect().width + 0.5)).length,
    )
    expect(wider).toBe(0)
    expect(await week.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(errors).toEqual([])
    await testInfo.attach(`hr-leave-team-week-bar-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
