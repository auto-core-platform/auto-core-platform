import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { deErrorCode } from './helpers/de-errors'
import { mockPlatformTenantHistory } from './utils/platform-tenant-history-mock'
import dePlatform from '../../../locales/de/platform.json' with { type: 'json' }

/**
 * AUT-1502: a SUPER_ADMIN onboards a new tenant without SQL. After "create" the detail opens, the first admin
 * is invited into the target tenant (the caller is not a member there) and the member count rises to 1.
 */

type MockTenant = {
  id: string
  name: string
  slug: string
  isActive: boolean
  customFieldsEnabled: boolean
  publicApiWriteEnabled: boolean
  memberCount: number
  createdAt: string
  updatedAt: string
}

const NOW = '2026-12-01T08:00:00.000Z'
const T = dePlatform.tenants

function tenantRow(id: string, name: string, slug: string, memberCount: number, isActive = true): MockTenant {
  return {
    id,
    name,
    slug,
    isActive,
    customFieldsEnabled: false,
    publicApiWriteEnabled: false,
    memberCount,
    createdAt: NOW,
    updatedAt: NOW,
  }
}

async function mockPlatform(
  page: Page,
  options: { platformRole?: 'SUPER_ADMIN' | null; initial: MockTenant[]; inviteError?: { status: number; code: string } },
) {
  const tenants = [...options.initial]
  const invites: { id: string; body: { email: string; role: string } }[] = []

  await page.addInitScript((role) => {
    if (role) window.localStorage.setItem('e2e-platform-role', role)
  }, options.platformRole ?? null)
  await ensureDefaultScopeContextHandshake(page)
  await mockPlatformTenantHistory(page)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
    )
  }

  await page.route(/\/api\/platform\/tenants\/([^/?]+)\/members\/invite$/, async (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[4]
    const body = route.request().postDataJSON() as { email: string; role: string }
    if (options.inviteError) {
      await route.fulfill({
        status: options.inviteError.status,
        contentType: 'application/json',
        body: JSON.stringify({ code: options.inviteError.code, message: 'rejected' }),
      })
      return
    }
    invites.push({ id, body })
    const tenant = tenants.find((row) => row.id === id)
    if (tenant) tenant.memberCount += 1
    await route.fulfill({
      status: 201,
      contentType: 'application/json',
      body: JSON.stringify({ id: 'member-1', userId: 'user-new', email: body.email, role: body.role }),
    })
  })

  await page.route(AutoCorePage.apiRouteMatcher('/api/platform/tenants'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name: string; slug: string }
      const created = tenantRow('tenant-new', body.name, body.slug, 0)
      tenants.push(created)
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
      return
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ data: tenants, meta: { total: tenants.length, page: 1, limit: 100, totalPages: 1 } }),
    })
  })

  return { invites }
}

function rowFor(page: Page, text: string) {
  return page.locator('[data-table-row="true"]').filter({ hasText: text }).first()
}

for (const viewport of [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Platform tenant onboarding (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('create with first admin opens the new tenant and the member count becomes 1', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { invites } = await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-1', 'Autohaus Alt', 'autohaus-alt', 3)],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await page.getByRole('button', { name: T.createButton }).click()
      const dialog = page.getByRole('dialog', { name: T.createDialog.title })
      await dialog.getByLabel(T.form.name).fill('Autohaus Gruber GmbH')
      await dialog.getByLabel(T.form.slug).fill('autohaus-gruber')
      await dialog.getByLabel(T.createDialog.adminEmail).fill('chef@gruber.example')
      await dialog.getByRole('button', { name: T.createDialog.submit }).click()

      const sheet = page.getByRole('dialog', { name: T.editSheet.title })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByLabel(T.form.name)).toHaveValue('Autohaus Gruber GmbH')
      await expect(sheet.getByText(T.editSheet.currentMembers.replace('{{count}}', '1'))).toBeVisible()
      expect(invites).toEqual([{ id: 'tenant-new', body: { email: 'chef@gruber.example', role: 'ADMIN' } }])
      await testInfo.attach(`platform-tenant-created-detail-members-1-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.keyboard.press('Escape')
      await expect(sheet).toBeHidden()
      await expect(rowFor(page, 'Autohaus Gruber GmbH')).toContainText('1')
      expect(errors).toEqual([])
    })

    test('a similar tenant name warns with a link; cancel creates nothing, confirm creates', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-1', 'Autohaus Gruber GmbH', 'autohaus-gruber', 2)],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await page.getByRole('button', { name: T.createButton }).click()
      const dialog = page.getByRole('dialog', { name: T.createDialog.title })
      await dialog.getByLabel(T.form.name).fill('Autohaus Gruber GmbH')
      await dialog.getByLabel(T.form.slug).fill('autohaus-gruber-2')
      await dialog.getByRole('button', { name: T.createDialog.submit }).click()

      const warning = dialog.getByTestId('platform-tenant-similar-warning')
      await expect(warning).toBeVisible()
      await expect(warning.getByRole('button', { name: /Autohaus Gruber GmbH \(autohaus-gruber,/ })).toBeVisible()
      const link = warning.getByRole('button', { name: /angelegt am 01\.12\.2026\)/ })
      await expect(link).toBeVisible()
      const [linkBox, dialogBox] = [await link.boundingBox(), await dialog.boundingBox()]
      expect(linkBox!.x + linkBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width)
      await testInfo.attach(`platform-tenant-similar-warning-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await warning.getByRole('button', { name: T.similar.cancel }).click()
      await expect(warning).toBeHidden()
      await expect(rowFor(page, 'Autohaus Gruber GmbH')).toHaveCount(1)
      await dialog.getByRole('button', { name: T.createDialog.submit }).click()
      await warning.getByRole('button', { name: T.similar.confirm }).click()

      await expect(page.getByRole('dialog', { name: T.editSheet.title })).toBeVisible()
      await expect(page.getByRole('dialog', { name: T.editSheet.title }).getByLabel(T.form.slug)).toHaveValue(
        'autohaus-gruber-2',
      )
      await testInfo.attach(`platform-tenant-similar-confirmed-created-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('empty tenant shows the next step and an invite from the detail raises the count', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { invites } = await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-2', 'Autohaus Leer', 'autohaus-leer', 0)],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await rowFor(page, 'Autohaus Leer').click()
      const sheet = page.getByRole('dialog', { name: T.editSheet.title })
      await expect(sheet.getByTestId('platform-tenant-invite-empty')).toHaveText(T.invite.emptyHint)
      await expect(sheet.getByText(T.editSheet.currentMembers.replace('{{count}}', '0'))).toBeVisible()
      await testInfo.attach(`platform-tenant-empty-detail-invite-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await sheet.getByLabel(T.invite.email).fill('chef@leer.example')
      await sheet.getByLabel(T.invite.role).click()
      await page.getByRole('option', { name: T.invite.roleOwner }).click()
      await sheet.getByRole('button', { name: T.invite.submit }).click()

      await expect(sheet.getByText(T.editSheet.currentMembers.replace('{{count}}', '1'))).toBeVisible()
      await expect(sheet.getByTestId('platform-tenant-invite-empty')).toHaveCount(0)
      expect(invites).toEqual([{ id: 'tenant-2', body: { email: 'chef@leer.example', role: 'OWNER' } }])
      await testInfo.attach(`platform-tenant-invited-members-1-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('a rejected invite shows the translated error code and keeps the count', async ({ page }, testInfo) => {
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-3', 'Autohaus Pausiert', 'autohaus-pausiert', 0)],
        inviteError: { status: 409, code: 'PLATFORM_TENANT_INACTIVE' },
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await rowFor(page, 'Autohaus Pausiert').click()
      const sheet = page.getByRole('dialog', { name: T.editSheet.title })
      await sheet.getByLabel(T.invite.email).fill('chef@pausiert.example')
      await sheet.getByRole('button', { name: T.invite.submit }).click()

      await expect(page.getByText(deErrorCode('PLATFORM_TENANT_INACTIVE'))).toBeVisible()
      await expect(sheet.getByText(T.editSheet.currentMembers.replace('{{count}}', '0'))).toBeVisible()
      await testInfo.attach(`platform-tenant-invite-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test('non super admins are redirected away from the tenants page', async ({ page }, testInfo) => {
  await mockPlatform(page, { platformRole: null, initial: [] })
  await page.goto('/platform/tenants')
  await page.waitForLoadState('networkidle')
  await expect(page).not.toHaveURL(/\/platform\/tenants/)
  await testInfo.attach('platform-tenants-non-super-admin-redirect-de', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})
