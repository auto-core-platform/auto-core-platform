import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { mockOnboarding } from './helpers/platform-onboarding'
import { trackErrors } from './utils/track-errors'

/** AUT-1517: the tenant list filters Aktiv / Inaktiv / Alle (default Aktiv), keeps it in the URL and counts per status. */

const NOW = '2026-12-01T08:00:00.000Z'
const tenant = (n: number, isActive: boolean) => ({
  id: `tenant-${n}`,
  name: `${isActive ? 'Aktivhaus' : 'Sperrhaus'} ${n}`,
  slug: `${isActive ? 'aktivhaus' : 'sperrhaus'}-${n}`,
  isActive,
  customFieldsEnabled: false,
  publicApiWriteEnabled: false,
  counterCollectiveBillingEnabled: false,
  memberCount: 1,
  hasOwner: true,
  onboarding: mockOnboarding(),
  createdAt: NOW,
  updatedAt: NOW,
})
const ALL = [tenant(1, true), tenant(2, true), tenant(3, true), tenant(4, false), tenant(5, false)]

async function mockTenants(page: Page, options: { fail?: boolean; rows?: ReturnType<typeof tenant>[] } = {}) {
  const rows = options.rows ?? ALL
  const requests: URL[] = []
  await page.addInitScript(() => window.localStorage.setItem('e2e-platform-role', 'SUPER_ADMIN'))
  await ensureDefaultScopeContextHandshake(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/platform/tenants'), async (route) => {
    const url = new URL(route.request().url())
    requests.push(url)
    if (options.fail) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
      return
    }
    const only = url.searchParams.get('onlyInactive') === 'true'
    const includeInactive = url.searchParams.get('includeInactive') === 'true'
    const matches = rows.filter((row) => (only ? !row.isActive : includeInactive || row.isActive))
    const limit = Number(url.searchParams.get('limit') ?? 25)
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: matches.slice(0, limit),
        meta: { total: matches.length, page: 1, limit, totalPages: Math.max(1, Math.ceil(matches.length / limit)) },
      }),
    })
  })
  return { requests }
}

for (const viewport of [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Platform tenants status filter (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('defaults to Aktiv and shows counts per status', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockTenants(page)
      await page.goto('/platform/tenants')
      await expect(page.getByText('Aktivhaus 1').first()).toBeVisible()
      await expect(page.getByText('Sperrhaus 4')).toHaveCount(0)
      await expect(page.getByTestId('tenant-status-filter-active')).toContainText('(3)')
      await expect(page.getByTestId('tenant-status-filter-inactive')).toContainText('(2)')
      await expect(page.getByTestId('tenant-status-filter-all')).toContainText('(5)')
      await testInfo.attach(`platform-tenants-status-default-active-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('Inaktiv shows only inactive tenants and writes the URL', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { requests } = await mockTenants(page)
      await page.goto('/platform/tenants')
      await expect(page.getByText('Aktivhaus 1').first()).toBeVisible()
      const inactive = page.getByTestId('tenant-status-filter-inactive')
      expect((await inactive.boundingBox())?.height).toBeGreaterThanOrEqual(44)
      await inactive.click()
      await expect(page.getByText('Sperrhaus 4').first()).toBeVisible()
      await expect(page.getByText('Aktivhaus 1')).toHaveCount(0)
      await expect(page).toHaveURL(/status=inactive/)
      expect(requests.at(-1)?.searchParams.get('onlyInactive')).toBe('true')
      await testInfo.attach(`platform-tenants-status-inactive-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('Alle shows active and inactive; a status link restores the filter', async ({ page }, testInfo) => {
      await mockTenants(page)
      await page.goto('/platform/tenants?status=all')
      await expect(page.getByText('Aktivhaus 1').first()).toBeVisible()
      await expect(page.getByText('Sperrhaus 5').first()).toBeVisible()
      await expect(page.getByTestId('tenant-status-filter-all')).toHaveAttribute('data-state', 'on')
      await testInfo.attach(`platform-tenants-status-all-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('no inactive tenants shows the empty state', async ({ page }, testInfo) => {
      await mockTenants(page, { rows: [tenant(1, true)] })
      await page.goto('/platform/tenants?status=inactive')
      await expect(page.getByTestId('tenant-status-filter-inactive')).toContainText('(0)')
      await expect(page.getByText('Aktivhaus 1')).toHaveCount(0)
      await testInfo.attach(`platform-tenants-status-inactive-empty-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('a failed load shows the error with retry', async ({ page }, testInfo) => {
      await mockTenants(page, { fail: true })
      await page.goto('/platform/tenants?status=inactive')
      await expect(page.getByRole('button', { name: /erneut|Retry|Wiederholen/i }).first()).toBeVisible()
      await testInfo.attach(`platform-tenants-status-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}
