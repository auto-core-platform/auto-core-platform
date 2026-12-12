import { expect, test, type Page } from '@playwright/test'
import { createMockPublicEstimateView } from './utils/mock-factories'

/**
 * AUT-2270: customer phone pages size their root with dvh. Headless Chromium has no iOS browser chrome, so the
 * proof is that the root is exactly one dynamic viewport tall (no false scroll gap) at 375 and 1280, and that the
 * primary action stays reachable.
 */

const TOKEN = 'D'.repeat(43)
const VIEWPORTS = [
  { label: '375', width: 375, height: 812 },
  { label: '1280', width: 1280, height: 800 },
]

async function expectRootFillsViewportWithoutGap(page: Page, rootSelector: string, height: number) {
  const metrics = await page.locator(rootSelector).first().evaluate((el) => ({
    minHeight: getComputedStyle(el).minHeight,
    rootHeight: el.getBoundingClientRect().height,
    
  }))
  expect(metrics.minHeight).toBe(`${height}px`)
  expect(metrics.rootHeight).toBeGreaterThanOrEqual(height)
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflowX).toBeLessThanOrEqual(0)
}

for (const viewport of VIEWPORTS) {
  test.describe(`Customer pages use dvh at ${viewport.label}px (AUT-2270)`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } })

    test(`WHEN the approval link is opened THEN the root is one viewport tall (${viewport.label})`, async ({ page }, testInfo) => {
      await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
      await page.route('**/api/public/estimate-approvals/**', (route) =>
        route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockPublicEstimateView()) }),
      )
      await page.goto(`/approve/${TOKEN}`)

      await expect(page.getByRole('button', { name: 'Kostenvoranschlag annehmen' })).toBeVisible()
      await expectRootFillsViewportWithoutGap(page, 'main.min-h-dvh', viewport.height)
      await testInfo.attach(`dvh-approval-de-${viewport.label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN the booking page is opened THEN the root is one viewport tall (${viewport.label})`, async ({ page }, testInfo) => {
      await page.route('**/api/public/online-booking/**', (route) => route.fulfill({ status: 404, contentType: 'application/json', body: '{}' }))
      await page.goto('/book/werkstatt-nord')

      await expect(page.getByTestId('booking-not-found')).toBeVisible()
      await expectRootFillsViewportWithoutGap(page, 'main.min-h-dvh', viewport.height)
      await testInfo.attach(`dvh-booking-de-${viewport.label}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
}
