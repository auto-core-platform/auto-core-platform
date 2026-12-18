import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { mockLeaveApprovalDefaults } from './fixtures/hr-leave'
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

  for (const viewport of VIEWPORTS) {
    test(`WHEN ACCOUNTING opens /hr/leave at ${viewport.name}px THEN the page renders and no team-leave request is sent`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const errors = trackErrors(page)
      const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ACCOUNTING'))
      for (const base of ['/api/me/sites', '/api/saved-views']) {
        await page.route(AutoCorePage.apiRouteMatcher(base), (route) => route.fulfill(json([])))
      }
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me'), (route) =>
        route.fulfill(
          json({
            employee: { id: '11111111-1111-4111-8111-111111111111', name: 'Erika Buchhaltung', role: 'OFFICE', hiredOn: '2020-01-01', annualLeaveMinutes: 12875 },
            clockState: 'CLOCKED_OUT',
            remainingLeaveMinutes: 12875,
            timezone: 'Europe/Vienna',
          }),
        ),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/me/leave'), (route) =>
        route.fulfill(json({ year: 2026, allowanceMinutes: 12875, carryoverMinutes: 0, remainingMinutes: 12875, bookings: [] })),
      )
      await mockLeaveApprovalDefaults(page)
      const teamLeaveRequests: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/hr/leave'), (route) => {
        teamLeaveRequests.push(route.request().url())
        return route.fulfill({ status: 403, contentType: 'application/json', body: '{}' })
      })
      await ensureDefaultScopeContextHandshake(page)
      await page.goto('/hr/leave')
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await expect(page.getByTestId('team-leave-grid')).toHaveCount(0)
      expect(teamLeaveRequests).toEqual([])
      expect(errors).toEqual([])
      await testInfo.attach(`hr-leave-accounting-no-team-request-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})
