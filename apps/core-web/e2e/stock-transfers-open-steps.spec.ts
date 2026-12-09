import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

// The e2e session works at this site (AUT-1682).
const ACTIVE_SITE_ID = 'e2e-site-id'
const OTHER_SITE_ID = 'site-other'

async function openMenu(page: Page, count: number, width = 1280) {
  const site = (id: string, code: string, name: string) => ({ id, code, name, legalEntityId: 'entity-1', legalEntityName: 'DE GmbH' })
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill({ json: [site(ACTIVE_SITE_ID, 'VIE', 'Wien'), site(OTHER_SITE_ID, 'GRZ', 'Graz')] }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers/open-steps'), (route) => {
    expect(new URL(route.request().url()).searchParams.get('siteId')).toBe(ACTIVE_SITE_ID)
    return route.fulfill({ json: { count } })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill({ json: [] }))
  await page.setViewportSize({ width, height: 800 })
  await page.goto('/stock-transfers')
  const entry = page.getByRole('link', { name: /^Umlagerungen/ }).first()
  await expect(page.getByRole('heading', { name: 'Umlagerungen' }).first()).toBeVisible()
  await entry.scrollIntoViewIfNeeded()
  return entry
}

/** The toast fades in: wait until it is opaque and in place, then capture the toast itself. */
async function settledToastShot(page: Page) {
  const toast = page.locator('[data-sonner-toast]').first()
  await expect(toast).toHaveCSS('opacity', '1')
  await expect(toast).toHaveAttribute('data-visible', 'true')
  await page.waitForTimeout(500)
  return toast.screenshot()
}

test.describe('Stock transfers — open steps in the menu (AUT-1682)', () => {
  test('shows the steps waiting for the active site', async ({ page }, testInfo) => {
    const entry = await openMenu(page, 3)

    const badge = entry.getByTestId('stock-transfers-open-steps')
    await expect(badge).toHaveText('3')
    await expect(badge).toHaveAccessibleName('3 offene Schritte')
    await testInfo.attach('transfer-menu-open-steps-de-1280', {
      body: await page.locator('[data-sidebar="sidebar"]').first().screenshot(),
      contentType: 'image/png',
    })
  })

  test('shows no counter when nothing waits for the active site', async ({ page }, testInfo) => {
    const entry = await openMenu(page, 0)

    await expect(entry).toBeVisible()
    await expect(page.getByTestId('stock-transfers-open-steps')).toHaveCount(0)
    await testInfo.attach('transfer-menu-no-open-steps-de-1280', {
      body: await page.locator('[data-sidebar="sidebar"]').first().screenshot(),
      contentType: 'image/png',
    })
  })

  test('a live request from Graz raises a notice at Wien', async ({ page }, testInfo) => {
    await openMenu(page, 1)

    await page.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent('acp:stock-transfer-updated', { detail })),
      {
        action: 'CREATED',
        transfer: {
          status: 'REQUESTED',
          transferNumber: 'TR-2026-0042',
          fromSiteId: ACTIVE_SITE_ID,
          fromSiteName: 'Wien',
          toSiteId: OTHER_SITE_ID,
          toSiteName: 'Graz',
          lines: [{}],
        },
      },
    )

    await expect(page.getByText('Neue Anfrage TR-2026-0042 aus Graz')).toBeVisible()
    await testInfo.attach('transfer-notice-new-request-de-1280', { body: await settledToastShot(page), contentType: 'image/png' })
  })

  test('a shipment notice at the destination site shows the position count', async ({ page }, testInfo) => {
    await openMenu(page, 1)

    await page.evaluate(
      (detail) => window.dispatchEvent(new CustomEvent('acp:stock-transfer-updated', { detail })),
      {
        action: 'UPDATED',
        transfer: {
          status: 'SHIPPED',
          transferNumber: 'TR-2026-0043',
          fromSiteId: OTHER_SITE_ID,
          toSiteId: ACTIVE_SITE_ID,
          lines: [{}, {}, {}],
        },
      },
    )

    await expect(page.getByText('TR-2026-0043 versendet (3 Pos.)')).toBeVisible()
    await testInfo.attach('transfer-notice-shipped-de-1280', { body: await settledToastShot(page), contentType: 'image/png' })
  })
})
