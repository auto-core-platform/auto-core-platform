import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { deErrorCode } from './helpers/de-errors'
import { mockOnboarding, type OnboardingStepId } from './helpers/platform-onboarding'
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
  onboarding: ReturnType<typeof mockOnboarding>
  createdAt: string
  updatedAt: string
}

const NOW = '2026-12-01T08:00:00.000Z'
const T = dePlatform.tenants

function tenantRow(
  id: string,
  name: string,
  slug: string,
  memberCount: number,
  isActive = true,
  doneSteps: OnboardingStepId[] = memberCount > 0 ? ['adminInvited'] : [],
  createdAt = NOW,
): MockTenant {
  return {
    id,
    name,
    slug,
    isActive,
    customFieldsEnabled: false,
    publicApiWriteEnabled: false,
    memberCount,
    onboarding: mockOnboarding(doneSteps),
    createdAt,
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
    if (tenant) {
      tenant.memberCount += 1
      tenant.onboarding = mockOnboarding(['adminInvited'])
    }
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

    test('list shows setup progress and created date, and the open filter hides finished tenants', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [
          tenantRow('t-new', 'Autohaus Neu', 'autohaus-neu', 0),
          tenantRow('t-part', 'Autohaus Teil', 'autohaus-teil', 1, true, ['adminInvited', 'legalEntity']),
          tenantRow('t-full', 'Autohaus Fertig', 'autohaus-fertig', 4, true, [
            'adminInvited',
            'legalEntity',
            'site',
            'financeSettings',
            'firstData',
          ], '2026-03-15T10:00:00.000Z'),
        ],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await expect(rowFor(page, 'Autohaus Neu')).toContainText('0/5')
      await expect(rowFor(page, 'Autohaus Teil')).toContainText('2/5')
      await expect(rowFor(page, 'Autohaus Fertig')).toContainText('5/5')
      await expect(rowFor(page, 'Autohaus Fertig')).toContainText('2026')
      await testInfo.attach(`platform-tenants-list-onboarding-progress-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await page.getByRole('checkbox', { name: T.onboarding.filterOpen }).click()
      await expect(page.getByRole('checkbox', { name: T.onboarding.filterOpen })).toBeChecked()
      await expect(rowFor(page, 'Autohaus Neu')).toBeVisible()
      await expect(rowFor(page, 'Autohaus Teil')).toBeVisible()
      await expect(page.getByText('Autohaus Fertig')).toHaveCount(0)
      await testInfo.attach(`platform-tenants-filter-setup-open-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('detail lists the open steps and marks the next one', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('t-part', 'Autohaus Teil', 'autohaus-teil', 1, true, ['adminInvited', 'legalEntity'])],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await rowFor(page, 'Autohaus Teil').click()
      const sheet = page.getByRole('dialog', { name: T.editSheet.title })
      const checklist = sheet.getByRole('region', { name: new RegExp(`${T.onboarding.title} 2/5`) })
      await expect(checklist).toBeVisible()
      await expect(checklist.locator('[data-step-done="true"]')).toHaveCount(2)
      await expect(checklist.locator('[data-step-done="false"]')).toHaveCount(3)
      await expect(checklist.getByTestId('tenant-onboarding-next')).toHaveText(T.onboarding.upNext)
      await expect(checklist.locator('li', { hasText: T.onboarding.steps.site })).toContainText(T.onboarding.upNext)
      await checklist.scrollIntoViewIfNeeded()
      await testInfo.attach(`platform-tenant-detail-open-steps-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('a newly created tenant starts at 0/5 with the admin as next step', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('t-old', 'Autohaus Alt', 'autohaus-alt', 3, true, ['adminInvited'])],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await page.getByRole('button', { name: T.createButton }).click()
      const dialog = page.getByRole('dialog', { name: T.createDialog.title })
      await dialog.getByLabel(T.form.name).fill('Autohaus Frisch')
      await dialog.getByLabel(T.form.slug).fill('autohaus-frisch')
      await dialog.getByRole('button', { name: T.createDialog.submit }).click()

      const sheet = page.getByRole('dialog', { name: T.editSheet.title })
      await expect(sheet.locator('li', { hasText: T.onboarding.steps.adminInvited })).toContainText(T.onboarding.upNext)
      await sheet.getByTestId('tenant-onboarding-next').scrollIntoViewIfNeeded()
      await testInfo.attach(`platform-tenant-created-next-step-admin-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.keyboard.press('Escape')
      await expect(sheet).toBeHidden()
      await expect(rowFor(page, 'Autohaus Frisch')).toContainText('0/5')
      expect(errors).toEqual([])
    })

    test('the open filter shows an empty list when every tenant is set up', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [
          tenantRow('t-full', 'Autohaus Fertig', 'autohaus-fertig', 4, true, [
            'adminInvited',
            'legalEntity',
            'site',
            'financeSettings',
            'firstData',
          ]),
        ],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await expect(rowFor(page, 'Autohaus Fertig')).toContainText('5/5')
      await page.getByRole('checkbox', { name: T.onboarding.filterOpen }).click()
      await expect(page.getByText('Autohaus Fertig')).toHaveCount(0)
      await testInfo.attach(`platform-tenants-filter-setup-open-empty-de-${viewport.name}`, {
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
