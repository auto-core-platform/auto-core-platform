import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { deErrorCode } from './helpers/de-errors'
import { mockOnboarding, type OnboardingStepId } from './helpers/platform-onboarding'
import { mockPlatformTenantHistory } from './utils/platform-tenant-history-mock'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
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

type MockMember = {
  id: string
  userId: string
  email: string
  displayName: string | null
  role: string
  isActive: boolean
  createdAt: string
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
  options: {
    platformRole?: 'SUPER_ADMIN' | null
    initial: MockTenant[]
    inviteError?: { status: number; code: string; params?: Record<string, string> }
    members?: MockMember[]
    membersStatus?: number
  },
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

  await page.route(/\/api\/platform\/tenants\/([^/?]+)\/members$/, async (route) => {
    await route.fulfill({
      status: options.membersStatus ?? 200,
      contentType: 'application/json',
      body: JSON.stringify(options.membersStatus ? { code: 'INTERNAL', message: 'boom' } : (options.members ?? [])),
    })
  })
  await page.route(/\/api\/platform\/tenants\/([^/?]+)\/members\/invite$/, async (route) => {
    const id = new URL(route.request().url()).pathname.split('/')[4]
    const body = route.request().postDataJSON() as { email: string; role: string }
    if (options.inviteError) {
      await route.fulfill({
        status: options.inviteError.status,
        contentType: 'application/json',
        body: JSON.stringify({ code: options.inviteError.code, message: 'rejected', params: options.inviteError.params }),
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
      body: JSON.stringify({
        id: 'member-1',
        tenantId: id,
        userId: 'user-new',
        email: body.email,
        role: body.role,
        invitationStatus: 'INVITED',
        emailSent: true,
        inviteLink: null,
      }),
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
    const params = new URL(route.request().url()).searchParams
    const limit = Number(params.get('limit') ?? 100)
    const pageNo = Number(params.get('page') ?? 1)
    const direction = params.get('sortDirection') === 'desc' ? -1 : 1
    const sorted =
      params.get('sortField') === 'createdAt'
        ? [...tenants].sort((a, b) => direction * a.createdAt.localeCompare(b.createdAt))
        : tenants
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        data: sorted.slice((pageNo - 1) * limit, pageNo * limit),
        meta: { total: tenants.length, page: pageNo, limit, totalPages: Math.max(1, Math.ceil(tenants.length / limit)) },
      }),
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
      await dialog.getByLabel(T.form.name, { exact: true }).fill('Autohaus Gruber GmbH')
      await dialog.getByLabel(T.form.slug, { exact: true }).fill('autohaus-gruber')
      await dialog.getByLabel(T.createDialog.adminEmail).fill('chef@gruber.example')
      await dialog.getByRole('button', { name: T.createDialog.submit }).click()

      const sheet = page.getByRole('dialog', { name: T.editSheet.title })
      await expect(sheet).toBeVisible()
      await expect(sheet.getByLabel(T.form.name, { exact: true })).toHaveValue('Autohaus Gruber GmbH')
      await expect(sheet.getByText(T.editSheet.currentMembers.replace('{{count}}', '1'))).toBeVisible()
      const successToasts = page.locator('[data-sonner-toast]')
      await expect(successToasts.filter({ hasText: T.toast.created })).toBeVisible()
      const sentText = T.inviteResult.sent.replace('{{email}}', 'chef@gruber.example')
      await expect(successToasts.filter({ hasText: sentText })).toBeVisible()
      await expect(successToasts.filter({ hasText: T.toast.created })).toHaveCSS('opacity', '1')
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

    // AUT-2384: a failed first-admin invitation shows one toast naming both facts, never the raw API text.
    for (const failure of [
      { name: 'idp-unavailable-503', status: 503, code: 'TENANT_MEMBER_IDP_UNAVAILABLE' },
      { name: 'generic-400', status: 400, code: 'HTTP_400' },
    ]) {
      test(`failed first-admin invitation after create shows exactly one toast (${failure.name})`, async ({ page }, testInfo) => {
        const errors = trackErrors(page, { status: failure.status, urlSuffix: '/members/invite' })
        await mockPlatform(page, {
          platformRole: 'SUPER_ADMIN',
          initial: [tenantRow('tenant-1', 'Autohaus Alt', 'autohaus-alt', 3)],
          inviteError: { status: failure.status, code: failure.code },
        })
        await page.goto('/platform/tenants')
        await page.waitForLoadState('networkidle')

        await page.getByRole('button', { name: T.createButton }).click()
        const dialog = page.getByRole('dialog', { name: T.createDialog.title })
        await dialog.getByLabel(T.form.name, { exact: true }).fill('Autohaus Gruber GmbH')
        await dialog.getByLabel(T.form.slug, { exact: true }).fill('autohaus-gruber')
        await dialog.getByLabel(T.createDialog.adminEmail).fill('chef@gruber.example')
        await dialog.getByRole('button', { name: T.createDialog.submit }).click()

        const toasts = page.locator('[data-sonner-toast]')
        await expect(toasts).toHaveCount(1)
        await expect(toasts.first()).toContainText(T.toast.createdInviteFailed.replace('{{email}}', 'chef@gruber.example'))
        await expect(toasts.first()).not.toContainText('rejected')
        await expect(toasts.first()).toHaveCSS('opacity', '1')
        await testInfo.attach(`platform-tenant-invite-failed-${failure.name}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        expect(errors).toEqual([])
      })
    }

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
      await dialog.getByLabel(T.form.name, { exact: true }).fill('Autohaus Gruber GmbH')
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

    test('slug is suggested from the name and an invalid slug is marked before any request', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      let postCount = 0
      page.on('request', (request) => {
        if (request.method() === 'POST' && request.url().includes('/api/platform/tenants')) postCount += 1
      })
      await mockPlatform(page, { platformRole: 'SUPER_ADMIN', initial: [] })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await page.getByRole('button', { name: T.createButton }).click()
      const dialog = page.getByRole('dialog', { name: T.createDialog.title })
      const slug = dialog.getByLabel(T.form.slug, { exact: true })
      await dialog.getByLabel(T.form.name, { exact: true }).fill('Autohaus Müller')
      await expect(slug).toHaveValue('autohaus-mueller')
      await testInfo.attach(`platform-tenant-slug-suggested-umlaut-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await dialog.getByLabel(T.form.name, { exact: true }).fill('Autohaus Gruber GmbH')
      await expect(slug).toHaveValue('autohaus-gruber-gmbh')
      await testInfo.attach(`platform-tenant-slug-suggested-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await slug.fill('Autohaus Gruber')
      await expect(slug).toHaveAttribute('aria-invalid', 'true')
      await expect(dialog.getByRole('alert')).toHaveText(T.form.slugInvalid)
      await dialog.getByRole('button', { name: T.createDialog.submit }).click()
      await expect(dialog).toBeVisible()
      expect(postCount).toBe(0)
      await testInfo.attach(`platform-tenant-slug-invalid-marked-de-${viewport.name}`, {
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
      await dialog.getByLabel(T.form.name, { exact: true }).fill('Autohaus Frisch')
      await dialog.getByLabel(T.form.slug, { exact: true }).fill('autohaus-frisch')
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

    for (const sort of [
      { label: 'no sort', query: '', attach: true },
      { label: 'a name sort from the URL', query: '?sortField=name&sortDirection=desc', attach: false },
    ]) {
      test(`the open filter finds the newest open tenant among more than 100 tenants with ${sort.label} and says what it checked`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const done: OnboardingStepId[] = ['adminInvited', 'legalEntity', 'site', 'financeSettings', 'firstData']
        const finished = Array.from({ length: 120 }, (_, index) => {
          const n = String(index + 1).padStart(3, '0')
          const day = String((index % 28) + 1).padStart(2, '0')
          return tenantRow(`t-${n}`, `Autohaus Alt ${n}`, `autohaus-alt-${n}`, 2, true, done, `2025-01-${day}T10:00:00.000Z`)
        })
        await mockPlatform(page, {
          platformRole: 'SUPER_ADMIN',
          initial: [
            ...finished,
            tenantRow('t-newest', 'Autohaus Allerneuest', 'autohaus-allerneuest', 0, true, [], '2026-12-01T10:00:00.000Z'),
          ],
        })
        await page.goto(`/platform/tenants${sort.query}`)
        await page.waitForLoadState('networkidle')

        await page.getByRole('checkbox', { name: T.onboarding.filterOpen }).click()
        await expect(rowFor(page, 'Autohaus Allerneuest')).toContainText('0/5')
        await expect(page.getByRole('status').filter({ hasText: '100' })).toBeVisible()
        if (sort.attach) {
          await testInfo.attach(`platform-tenants-filter-setup-open-capped-de-${viewport.name}`, {
            body: await page.screenshot(),
            contentType: 'image/png',
          })
        }
        expect(errors).toEqual([])
      })
    }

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

/** AUT-1513: the tenant detail lists members (email, role, status), owners and admins first. */
const MEMBERS: MockMember[] = [
  { id: 'm-1', userId: 'u-1', email: 'testauto@auto.core.at', displayName: 'Test Auto', role: 'ADMIN', isActive: true, createdAt: NOW },
  { id: 'm-2', userId: 'u-2', email: 'werkstatt@autohaus.example', displayName: null, role: 'TECH', isActive: true, createdAt: NOW },
  { id: 'm-3', userId: 'u-3', email: 'ehemalig@autohaus.example', displayName: null, role: 'SALES', isActive: false, createdAt: NOW },
]

for (const viewport of [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Platform tenant members (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    test('detail lists members with role and status', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-5', 'Default Workshop', 'default-workshop', 3)],
        members: MEMBERS,
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await rowFor(page, 'Default Workshop').click()
      const section = page.getByTestId('platform-tenant-members')
      await expect(section.getByRole('heading', { name: T.members.title })).toBeVisible()
      const rows = section.getByTestId('platform-tenant-member')
      await expect(rows).toHaveCount(3)
      await expect(rows.first()).toContainText('testauto@auto.core.at')
      await expect(rows.first()).toContainText(deEnums.tenantMemberRole.ADMIN)
      await expect(rows.first()).toContainText(T.members.active)
      await expect(rows.nth(2)).toContainText(T.members.inactive)
      await section.scrollIntoViewIfNeeded()
      await testInfo.attach(`platform-tenant-members-listed-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('tenant without members shows the empty state', async ({ page }, testInfo) => {
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-6', 'Autohaus Leer', 'autohaus-leer', 0)],
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await rowFor(page, 'Autohaus Leer').click()
      const empty = page.getByTestId('platform-tenant-members-empty')
      await expect(empty).toHaveText(T.members.empty)
      await empty.scrollIntoViewIfNeeded()
      await testInfo.attach(`platform-tenant-members-empty-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test('a failing members request shows an error', async ({ page }, testInfo) => {
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-7', 'Autohaus Fehler', 'autohaus-fehler', 2)],
        membersStatus: 500,
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')

      await rowFor(page, 'Autohaus Fehler').click()
      const section = page.getByTestId('platform-tenant-members')
      await expect(section.getByText(T.members.loadFailed)).toBeVisible()
      await section.scrollIntoViewIfNeeded()
      await testInfo.attach(`platform-tenant-members-error-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  })
}

test('non super admins are redirected away from the tenants page', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
  await mockPlatform(page, { platformRole: null, initial: [] })
  await page.goto('/platform/tenants')
  await page.waitForLoadState('networkidle')
  await expect(page).not.toHaveURL(/\/platform\/tenants/)
  await testInfo.attach('platform-tenants-non-super-admin-redirect-de', {
    body: await page.screenshot(),
    contentType: 'image/png',
  })
})

// AUT-3222: inviting an existing member never changes role or status; resend and reactivate are separate.
for (const viewport of [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Platform invite of an existing member (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    async function inviteExisting(page: Page, member: { role: 'OWNER' | 'ADMIN'; isActive: boolean }) {
      const listed: MockMember = {
        id: 'member-1',
        userId: 'user-1',
        email: 'chef@bestand.example',
        displayName: null,
        createdAt: NOW,
        ...member,
      }
      await mockPlatform(page, {
        platformRole: 'SUPER_ADMIN',
        initial: [tenantRow('tenant-4', 'Autohaus Bestand', 'autohaus-bestand', 1)],
        members: [listed],
        inviteError: {
          status: 409,
          code: 'TENANT_MEMBER_ALREADY_EXISTS',
          params: { memberId: 'member-1', role: member.role, isActive: String(member.isActive) },
        },
      })
      const actions: string[] = []
      await page.route(/\/members\/member-1\/(resend-invite|reactivate)$/, async (route) => {
        const action = new URL(route.request().url()).pathname.split('/').at(-1)!
        actions.push(action)
        if (action === 'reactivate') listed.isActive = true
        const result = { tenantId: 'tenant-4', email: listed.email, emailSent: true, invitationStatus: 'INVITED' }
        await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(result) })
      })
      await page.goto('/platform/tenants')
      await page.waitForLoadState('networkidle')
      await rowFor(page, 'Autohaus Bestand').click()
      const sheet = page.getByRole('dialog', { name: T.editSheet.title })
      await sheet.getByLabel(T.invite.email).fill('chef@bestand.example')
      await sheet.getByRole('button', { name: T.invite.submit }).click()
      const notice = sheet.getByTestId('platform-tenant-existing-member')
      await notice.scrollIntoViewIfNeeded()
      return { notice, actions }
    }

    test('an existing owner is named and only resent the invitation', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 409, urlSuffix: '/members/invite' })
      const { notice, actions } = await inviteExisting(page, { role: 'OWNER', isActive: true })

      await expect(notice).toContainText(T.existingMember.active.replace('{{role}}', deEnums.tenantMemberRole.OWNER))
      const resend = notice.getByRole('button', { name: T.existingMember.resend })
      expect((await resend.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await testInfo.attach(`platform-tenant-invite-existing-owner-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await resend.click()

      const sentTo = T.inviteResult.sent.replace('{{email}}', 'chef@bestand.example')
      await expect(page.getByTestId('platform-tenant-invite-result')).toContainText(sentTo)

      await expect(page.locator('[data-sonner-toast]').filter({ hasText: sentTo })).toHaveCSS('opacity', '1')
      expect(actions).toEqual(['resend-invite'])
      await testInfo.attach(`platform-tenant-invite-existing-resent-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('a deactivated member is reactivated only after confirmation', async ({ page }, testInfo) => {
      const errors = trackErrors(page, { status: 409, urlSuffix: '/members/invite' })
      const { notice, actions } = await inviteExisting(page, { role: 'ADMIN', isActive: false })

      await expect(notice).toContainText(T.existingMember.inactive.replace('{{role}}', deEnums.tenantMemberRole.ADMIN))
      await expect(notice.getByRole('button', { name: T.existingMember.resend })).toHaveCount(0)
      await testInfo.attach(`platform-tenant-invite-existing-deactivated-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await notice.getByRole('button', { name: T.existingMember.reactivate }).click()
      const confirm = page.getByRole('alertdialog', { name: T.existingMember.confirmTitle })
      await expect(confirm).toContainText('chef@bestand.example')
      await testInfo.attach(`platform-tenant-reactivate-confirm-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await confirm.getByRole('button', { name: deCommon.actions.cancel }).click()
      await expect(confirm).toBeHidden()
      expect(actions).toEqual([])

      await notice.getByRole('button', { name: T.existingMember.reactivate }).click()
      await confirm.getByRole('button', { name: T.existingMember.reactivate }).click()

      await expect(notice.getByRole('button', { name: T.existingMember.resend })).toBeVisible()
      expect(actions).toEqual(['reactivate'])
      const row = page.getByTestId('platform-tenant-member')
      await expect(row.getByText(T.members.active, { exact: true })).toBeVisible()
      await expect(row.getByText(deEnums.tenantMemberRole.ADMIN, { exact: true })).toBeVisible()
      await testInfo.attach(`platform-tenant-reactivated-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  })
}
