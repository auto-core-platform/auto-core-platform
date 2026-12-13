import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'

/** AUT-1966: one term "Annahme" in menu, heading, tab title and Ctrl+K. */
for (const [width, height] of [[1280, 800], [375, 800]] as const) {
  test(`WHEN the advisor opens the intake THEN menu, heading and tab title all say Annahme (de-${width})`, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width, height })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill({ json: [] }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill({ json: { data: [] } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/scope-context'), (route) => route.fulfill({ json: {} }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) => route.fulfill({ json: { timezone: 'Europe/Vienna' } }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/planner'), (route) =>
      route.fulfill({ json: { timezone: 'Europe/Vienna', slotMinutes: 30, range: { from: '', to: '' }, bays: [], openings: [], holidays: [], employeesAway: [], bookings: [], onlineRequests: [] } }),
    )
    await page.goto('/workshop/intake')
    await expect(page.getByRole('heading', { name: 'Annahme', exact: true })).toBeVisible()
    await expect(page).toHaveTitle(/Annahme/)
    if (width > 400) {
      const sidebar = page.locator('[data-sidebar="sidebar"]')
      await expect(sidebar.getByRole('link', { name: 'Annahme', exact: true })).toHaveAttribute('aria-current', 'page')
      await expect(sidebar.getByRole('link', { name: 'Werkstattaufträge', exact: true })).not.toHaveAttribute('aria-current', 'page')
    }
    expect(errors).toEqual([])
    await testInfo.attach(`aut-1966-intake-naming-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
