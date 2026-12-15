import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deHr from '../../../locales/de/hr.json' with { type: 'json' }
import { ME_ID, isoDaysFromNow, json, mockHrLeave, trackErrors } from './fixtures/hr-leave'

/** AUT-2388: ACCOUNTING opens /hr/leave without any 403 (no employee list, no work schedule request). */
async function open(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  await mockHrLeave(page, { cancelled: false, cancelStatus: 200, from: '' }, 'own')
  const forbidden: string[] = []
  const deny = (route: import('@playwright/test').Route) => {
    forbidden.push(route.request().url())
    return route.fulfill({ ...json({ message: 'Missing permission for this operation.' }), status: 403 })
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/employees'), deny)
  await page.route(new RegExp(`/api/hr/employees/${ME_ID}/work-schedule`), deny)
  const errors = trackErrors(page)
  await new AutoCorePage(page, '').navigate('/hr/leave')
  await expect(page.locator('section[aria-labelledby=my-leave-heading]')).toContainText(
    isoDaysFromNow(14).split('-').reverse().join('.'),
  )
  return { errors, forbidden }
}

for (const width of [375, 1280]) {
  test(`AUT-2388: WHEN ACCOUNTING opens /hr/leave THEN own leave shows and no request is forbidden (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 900 })
    const { errors, forbidden } = await open(page)
    await expect(page.getByRole('button', { name: deHr.leave.bookLeave })).toBeVisible()
    await expect(page.getByText(/^Rest 2026:/)).toBeVisible()
    await testInfo.attach(`hr-leave-accounting-no-403-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
    expect(forbidden).toEqual([])
    expect(errors).toEqual([])
  })
}
