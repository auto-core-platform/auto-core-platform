import { expect, test, type Page } from '@playwright/test'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import dePlatform from '../../../locales/de/platform.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deHr from '../../../locales/de/hr.json' with { type: 'json' }
import { DE_CUSTOMERS } from './helpers/de-customers'
import { createMockListResponse } from './utils/mock-factories'
import { mockPlatformTenantHistory } from './utils/platform-tenant-history-mock'

/**
 * AUT-2460: the landing page follows the role. Mechanics land in their queue, office roles on the
 * dashboard, at login and at "/". At phone width the mechanic top bar keeps its label and sign-out apart.
 */
const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function asRole(page: Page, role: string) {
  await page.addInitScript((value) => window.localStorage.setItem('e2e-active-role', value), role)
}

/** Seeds the router state a protected URL leaves behind when it sends the visitor to /login. */
async function withStoredTarget(page: Page, pathname: string) {
  await page.addInitScript((target) => {
    if (window.location.pathname === '/login') {
      window.history.replaceState({ usr: { from: { pathname: target } }, key: 'aut2460', idx: 0 }, '')
    }
  }, pathname)
}

async function mockBackground(page: Page) {
  await page.route('**/api/auth/scope-context*', (route) => route.fulfill(json({})))
  await page.route('**/api/mechanic/queue*', (route) => route.fulfill(json({ data: [] })))
  await page.route('**/api/hr/me/clock*', (route) =>
    route.fulfill(json({ state: 'CLOCKED_OUT', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })),
  )
  await page.route('**/api/me/sites*', (route) => route.fulfill(json([])))
  await page.route('**/api/saved-views*', (route) => route.fulfill(json({ data: [] })))
}

async function mockEmptyCustomers(page: Page) {
  await page.route('**/api/customers/capped-count*', (route) => route.fulfill(json({ count: 0, isCapped: false })))
  await page.route('**/api/labor/price-groups*', (route) => route.fulfill(json({ data: [] })))
  await page.route(/\/api\/customers(\?.*)?$/, (route) => route.fulfill(json(createMockListResponse([]))))
}

const cases = [
  { role: 'TECH', path: '/login', target: '/mechanic/queue', name: 'mechanic-login-lands-on-queue' },
  { role: 'TECH', path: '/', target: '/mechanic/queue', name: 'mechanic-root-lands-on-queue' },
  { role: 'ADMIN', path: '/login', target: '/dashboard', name: 'office-login-lands-on-dashboard' },
  { role: 'ADMIN', path: '/', target: '/dashboard', name: 'office-root-lands-on-dashboard' },
]

test.describe('Post-login landing by role (AUT-2460)', () => {
  for (const size of [PHONE, DESKTOP]) {
    for (const c of cases) {
      test(`${c.role} opening ${c.path} ends on ${c.target} at ${size.width}px`, async ({ page }, testInfo) => {
        await page.setViewportSize(size)
        await asRole(page, c.role)
        await mockBackground(page)
        await page.goto(c.path)
        await expect(page).toHaveURL(new RegExp(`${c.target}$`))
        if (c.target === '/dashboard') {
          await expect(page.locator('#main-content').getByRole('heading', { level: 1 })).toBeVisible()
        } else {
          await expect(page.getByRole('heading', { name: deWorkshop.mechanic.queue.title })).toBeVisible()
        }
        await expect(page).not.toHaveURL(/\/inventory/)
        await testInfo.attach(`${c.name}-de-${size.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    }
  }

  test('a mechanic opening an office URL still sees the access-denied page', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await asRole(page, 'TECH')
    await mockBackground(page)
    await page.goto('/inventory')
    await expect(page).toHaveURL(/\/inventory$/)
    await expect(page.getByText('Bürozugang eingeschränkt')).toBeVisible()
    await testInfo.attach('mechanic-office-url-denied-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('mechanic top bar: label and sign-out do not touch at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await asRole(page, 'TECH')
    await mockBackground(page)
    await page.goto('/mechanic/queue')
    const label = page.locator('header').getByText('Mechaniker', { exact: true })
    const signOut = page.locator('header').getByRole('button', { name: 'Abmelden' })
    await expect(label).toBeVisible()
    await expect(signOut).toBeVisible()
    const a = (await label.boundingBox())!
    const b = (await signOut.boundingBox())!
    const apart = a.x + a.width + 4 <= b.x || b.x + b.width + 4 <= a.x || a.y + a.height + 4 <= b.y || b.y + b.height + 4 <= a.y
    expect(apart).toBe(true)
    await testInfo.attach('mechanic-topbar-apart-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  const stored = [
    { role: 'TECH', from: '/mechanic/leave', target: '/mechanic/leave', name: 'mechanic-stored-leave-kept' },
    { role: 'TECH', from: '/inventory', target: '/mechanic/queue', name: 'mechanic-stored-office-to-queue' },
    { role: 'ADMIN', from: '/customers', target: '/customers', name: 'office-stored-customers-kept' },
    { role: 'ADMIN', from: '/mechanic/queue', target: '/dashboard', name: 'office-stored-mechanic-to-dashboard' },
  ]
  for (const c of stored) {
    test(`${c.role} with stored target ${c.from} ends on ${c.target}`, async ({ page }, testInfo) => {
      await page.setViewportSize(PHONE)
      await asRole(page, c.role)
      await mockBackground(page)
      if (c.target === '/customers') await mockEmptyCustomers(page)
      await withStoredTarget(page, c.from)
      await page.goto('/login')
      await expect(page).toHaveURL(new RegExp(`${c.target}$`))
      if (c.target === '/mechanic/leave') {
        await expect(page.getByRole('heading', { name: deHr.leave.mechanic.title })).toBeVisible()
      } else if (c.target === '/mechanic/queue') {
        await expect(page.getByRole('heading', { name: deWorkshop.mechanic.queue.title })).toBeVisible()
      } else if (c.target === '/customers') {
        await expect(page.getByRole('heading', { level: 1, name: DE_CUSTOMERS.list.title })).toBeVisible()
        await expect(page.getByText(DE_CUSTOMERS.list.empty)).toBeVisible()
      } else {
        await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible()
      }
      await testInfo.attach(`${c.name}-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('a member of an inactive tenant opening /login sees the deactivation notice', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await page.addInitScript(() => window.localStorage.setItem('e2e-no-membership', 'tenant-inactive'))
    await mockBackground(page)
    await page.goto('/login')
    await expect(page.getByRole('heading', { name: deCommon.tenantInactive.title })).toBeVisible()
    await testInfo.attach('login-tenant-inactive-notice-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('a tenantless super admin with stored target /platform/tenants reaches the platform area', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await page.addInitScript(() => {
      window.localStorage.setItem('e2e-no-membership', 'true')
      window.localStorage.setItem('e2e-platform-role', 'SUPER_ADMIN')
    })
    await mockBackground(page)
    await mockPlatformTenantHistory(page)
    await page.route('**/api/platform/tenants*', (route) =>
      route.fulfill(json({ data: [], meta: { total: 0, page: 1, limit: 100, totalPages: 1 } })),
    )
    await withStoredTarget(page, '/platform/tenants')
    await page.goto('/login')
    await expect(page).toHaveURL(/\/platform\/tenants$/)
    await expect(page.getByRole('heading', { name: dePlatform.tenants.pageTitle })).toBeVisible()
    await testInfo.attach('login-platform-only-super-admin-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
