import { readFileSync } from 'node:fs'
import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { mockOnboarding } from './helpers/platform-onboarding'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-1515: the tenant list is searched, sorted and paged by the API. With 150 tenants the 101st and later ones are
 * reachable by paging and by search, and the page count comes from meta.totalPages.
 */

const NOW = '2026-12-01T08:00:00.000Z'
const ALL = Array.from({ length: 150 }, (_, index) => {
  const n = String(index + 1).padStart(3, '0')
  return {
    id: `tenant-${n}`,
    name: `Autohaus ${n}`,
    slug: `autohaus-${n}`,
    isActive: true,
    customFieldsEnabled: false,
    publicApiWriteEnabled: false,
    counterCollectiveBillingEnabled: false,
    memberCount: 1,
    hasOwner: true,
    onboarding: mockOnboarding(),
    createdAt: NOW,
    updatedAt: NOW,
  }
})

async function mockTenants(page: Page, options: { failSearch?: boolean } = {}) {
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
    const search = (url.searchParams.get('search') ?? '').toLowerCase()
    if (options.failSearch && search) {
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
      return
    }
    const pageNo = Number(url.searchParams.get('page') ?? 1)
    const limit = Number(url.searchParams.get('limit') ?? 25)
    const direction = url.searchParams.get('sortDirection') === 'desc' ? -1 : 1
    const matches = ALL.filter((row) => row.name.toLowerCase().includes(search) || row.slug.includes(search))
    if (url.searchParams.get('sortField') === 'name') {
      matches.sort((a, b) => direction * a.name.localeCompare(b.name))
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: matches.slice((pageNo - 1) * limit, pageNo * limit),
        meta: { total: matches.length, page: pageNo, limit, totalPages: Math.max(1, Math.ceil(matches.length / limit)) },
      }),
    })
  })
  return { requests }
}

for (const viewport of [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Platform tenants server paging (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('search finds the 150th tenant', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { requests } = await mockTenants(page)
      await page.goto('/platform/tenants')
      await expect(page.getByText('Autohaus 001').first()).toBeVisible()
      expect(requests.some((url) => url.searchParams.get('limit') === '10')).toBe(true)

      await page.getByPlaceholder(/Mandanten suchen/).fill('Autohaus 150')
      await expect(page.getByText('Autohaus 150').first()).toBeVisible()
      await testInfo.attach(`platform-tenants-search-150th-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(requests.some((url) => url.searchParams.get('search') === 'Autohaus 150' && url.searchParams.get('limit') === '10')).toBe(true)
      expect(errors).toEqual([])
    })

    test('paging reaches the last page of 150 tenants', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { requests } = await mockTenants(page)
      await page.goto('/platform/tenants?page=15')
      await expect(page.getByText('Autohaus 150').first()).toBeVisible()
      await expect(page.getByText('Autohaus 141').first()).toBeVisible()
      await testInfo.attach(`platform-tenants-last-page-15-de-${viewport.name}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
      expect(requests.some((url) => url.searchParams.get('page') === '15')).toBe(true)
      expect(errors).toEqual([])
    })

    test('server sorts by name descending', async ({ page }, testInfo) => {
      await mockTenants(page)
      await page.goto('/platform/tenants?sortField=name&sortDirection=desc')
      await expect(page.getByText('Autohaus 150').first()).toBeVisible()
      await expect(page.getByText('Autohaus 001')).toHaveCount(0)
      await testInfo.attach(`platform-tenants-sorted-name-desc-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('a failed search shows the load error with retry', async ({ page }, testInfo) => {
      await mockTenants(page, { failSearch: true })
      await page.goto('/platform/tenants?search=zzz')
      await expect(page.getByRole('button', { name: /erneut|Retry|Wiederholen/i }).first()).toBeVisible()
      await testInfo.attach(`platform-tenants-search-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test.describe('Platform tenants CSV (1280px)', () => {
  test('AUT-1516: CSV export has separate Name and Slug columns (desktop only: phones have no CSV button)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    const errors = trackErrors(page)
    await mockTenants(page)
    await page.goto('/platform/tenants')
    await expect(page.getByText('Autohaus 001').first()).toBeVisible()
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: /CSV/ }).first().click()
    const download = await downloadPromise
    const lines = readFileSync((await download.path())!, 'utf8').replace(/^\uFEFF/, '').split('\r\n').filter(Boolean)
    expect(lines[0]).toMatch(/^Name;Slug;/)
    expect(lines[1]).toMatch(/^Autohaus 001;autohaus-001;/)
    await testInfo.attach(`platform-tenants-csv-name-slug-de-1280`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    expect(errors).toEqual([])
  })
})
