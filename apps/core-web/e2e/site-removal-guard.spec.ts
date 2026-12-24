import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-3393: refused removals explain themselves, and the assignment pages work without a site. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

const site = {
  id: 'site-1', tenant_id: 'tenant-1', legal_entity_id: 'le-1', code: 'WIE', name: 'Wien',
  address_street: null, address_city: null, address_zip: null, timezone: 'Europe/Vienna',
  holiday_country_iso: 'AT', holiday_subdivision_code: null, is_active: true,
  legal_entity: { id: 'le-1', name: 'Example GmbH', country_iso: 'AT' },
  _count: { memberships: 1, bays: 0, storageLocations: 0 },
}
const self = { email: 'testauto@auto.core.at', firstName: 'Selma', lastName: 'Test' }
const owner = { email: 'chef@werkstatt.example', firstName: 'Chef', lastName: 'Test' }
const membership = (userId: string, user: typeof self, role: string) => ({
  id: `ms-${userId}`, user_id: userId, user, tenantMember: { role },
})
const teamMember = {
  id: 'm-self', tenantId: 'tenant-1', userId: 'user-self', ...self, role: 'ADMIN', isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}

async function mockApi(page: Page, options: { memberships?: unknown[]; refusal?: { status: number; code: string } } = {}) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: [teamMember], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([site])))
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/sites\/[^/]+\/memberships(\/.*)?$/), (route) => {
    const { refusal } = options
    if (route.request().method() === 'DELETE' && refusal) {
      return route.fulfill(json({ statusCode: refusal.status, code: refusal.code, message: 'refused' }, refusal.status))
    }
    return route.fulfill(json(options.memberships ?? []))
  })
}

const refusals = [
  {
    title: 'WHEN an admin removes the own last site THEN the refusal is shown and the row stays',
    member: membership('user-self', self, 'ADMIN'),
    refusal: { status: 409, code: 'SITE_MEMBERSHIP_OWN_LAST_SITE' },
    dialogText: 'Sie entfernen sich selbst',
    toast: 'Ihren letzten Standort können Sie nicht entfernen.',
    attachment: 'site-remove-own-last',
  },
  {
    title: 'WHEN an admin removes a site from an owner THEN the refusal is shown and the row stays',
    member: membership('user-owner', owner, 'OWNER'),
    refusal: { status: 403, code: 'SITE_MEMBERSHIP_OWNER_ONLY' },
    dialogText: 'Verliert den Zugriff auf Wien',
    toast: 'Standorte eines Inhabers kann nur ein Inhaber entfernen.',
    attachment: 'site-remove-owner',
  },
]

for (const scenario of refusals) {
  test(scenario.title, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const errors = trackErrors(page, { status: scenario.refusal.status, urlSuffix: `/memberships/${scenario.member.user_id}` })
    await mockApi(page, { memberships: [scenario.member], refusal: scenario.refusal })
    await new AutoCorePage(page, '').navigate('/settings/sites')

    await page.getByRole('button', { name: /^Entfernen/ }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(scenario.dialogText)
    await testInfo.attach(`${scenario.attachment}-confirm-de-375`, { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: 'Entfernen' }).click()

    await expect(page.locator('[data-sonner-toast]')).toContainText(scenario.toast)
    await expect(page.getByTestId('site-member-card')).toHaveCount(1)
    await expect(page.locator('[data-sonner-toast]')).toBeInViewport({ ratio: 1 })
    await testInfo.attach(`${scenario.attachment}-refused-de-375`, { body: await page.screenshot({ animations: 'disabled' }), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
}

/** Signs in without a session site; the saved-views call answers like a site-scoped endpoint would. */
async function openWithoutSite(page: Page, path: string) {
  await page.setViewportSize({ width: 375, height: 812 })
  await mockApi(page)
  await new AutoCorePage(page, '').navigate('/settings/team')
  await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
    route.fulfill(
      json({
        userId: 'user-self', email: self.email, tenantId: 'tenant-1', activeRole: 'ADMIN', activeSiteId: null,
        defaultLocale: 'de', preferredLocale: null, customFieldsEnabled: false,
        memberships: [{ tenantId: 'tenant-1', tenantName: 'Test', role: 'ADMIN' }],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) =>
    route.fulfill(json({ statusCode: 422, code: 'ACTIVE_SITE_REQUIRED', message: 'An active site is required.' }, 422)),
  )
  await page.goto(path)
  await page.waitForLoadState('networkidle')
}

test('WHEN an admin without a site opens /settings/team THEN the team list is usable', async ({ page }, testInfo) => {
  const errors = trackErrors(page, { status: 422, urlSuffix: '/api/saved-views' })
  await openWithoutSite(page, '/settings/team')

  await expect(page.locator('[data-table-row="true"]').filter({ hasText: 'Selma Test' })).toBeVisible()
  await expect(page.getByText('Kein Standort freigegeben.')).toHaveCount(0)
  await expectNoPageScroll(page)
  await testInfo.attach('admin-without-site-team-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors.filter((error) => !error.includes('/api/saved-views'))).toEqual([])
})

test('WHEN an admin without a site opens /settings/sites THEN a member can be assigned', async ({ page }, testInfo) => {
  const errors = trackErrors(page, { status: 422, urlSuffix: '/api/saved-views' })
  await openWithoutSite(page, '/settings/sites')

  await expect(page.getByText('Kein Standort freigegeben.')).toHaveCount(0)
  await page.locator('#site-member-add').click()
  await page.getByRole('option', { name: /testauto@auto\.core\.at/ }).click()
  const assigned = page.waitForRequest((request) => request.method() === 'POST' && request.url().includes('/api/sites/site-1/memberships'))
  await page.getByRole('button', { name: 'Zuordnung hinzufügen' }).click()
  expect((await assigned).postDataJSON()).toEqual({ userId: 'user-self' })
  await testInfo.attach('admin-without-site-sites-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors.filter((error) => !error.includes('/api/saved-views'))).toEqual([])
})
