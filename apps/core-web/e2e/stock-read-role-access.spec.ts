import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

const VIEWPORTS = [
  { name: '375', width: 375, height: 800 },
  { name: '1280', width: 1280, height: 800 },
] as const

const PAGES = [
  { slug: 'inventory', path: '/inventory', api: '/api/inventory' },
  { slug: 'stock-transfers', path: '/stock-transfers', api: '/api/stock-transfers' },
] as const

async function openAsAccounting(page: Page, path: string, api: string) {
  await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
  for (const base of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(base), (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }))
  }
  const requests: string[] = []
  await page.route(AutoCorePage.apiRouteMatcher(api), (route) => {
    requests.push(route.request().url())
    return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
  })
  await ensureDefaultScopeContextHandshake(page)
  await page.goto(path)
  return requests
}

test.describe('Stock read role access (AUT-2748)', () => {
  for (const viewport of VIEWPORTS) {
    for (const target of PAGES) {
      test(`WHEN ACCOUNTING opens ${target.path} at ${viewport.name}px THEN no access is shown, no menu entry, no request`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        const errors = trackErrors(page)
        const requests = await openAsAccounting(page, target.path, target.api)
        await expect(page.getByRole('status').filter({ hasText: deCommon.access.none })).toBeVisible()
        await expect(page.locator(`nav a[href="${target.path}"]`)).toHaveCount(0)
        expect(requests).toEqual([])
        expect(errors).toEqual([])
        await testInfo.attach(`${target.slug}-accounting-no-access-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }
})
