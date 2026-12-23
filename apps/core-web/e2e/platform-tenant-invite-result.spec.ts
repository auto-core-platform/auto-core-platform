import { test, expect, type Page } from '@playwright/test'

import dePlatform from '../../../locales/de/platform.json' with { type: 'json' }
import { createPlatformMockTenant, mockPlatformTenants, openTenantDetail } from './utils/platform-tenants-mock'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-3223: after an invitation the platform operator sees what really happened (mail sent, link to copy,
 * existing account) and can resend an open invitation without touching the role.
 */

const T = dePlatform.tenants
const EMAIL = 'chef@gruber.example'
const LINK = 'https://auth.example/set-password?oobCode=mock'
const withEmail = (text: string) => text.replace('{{email}}', EMAIL)

type Outcome = { invitationStatus: 'INVITED' | 'ACCEPTED'; emailSent: boolean; inviteLink: string | null }

async function openInviteTenant(page: Page, outcome: Outcome, resend?: { status: number; code: string }) {
  const resends: string[] = []
  await mockPlatformTenants(page, [createPlatformMockTenant({ name: 'Autohaus Gruber' })])
  const answer = (role: string) =>
    JSON.stringify({ id: 'm1', tenantId: 't1', userId: 'u1', email: EMAIL, role, ...outcome })
  // Registered after the shared mock, so these win.
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members$/, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: 'm1', userId: 'u1', email: EMAIL, displayName: null, role: 'OWNER', isActive: true, invitationStatus: 'INVITED', createdAt: '2026-01-01T00:00:00.000Z' },
      ]),
    }),
  )
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members\/invite$/, (route) =>
    route.fulfill({ status: 201, contentType: 'application/json', body: answer('ADMIN') }),
  )
  await page.route(/\/api\/platform\/tenants\/[^/?]+\/members\/[^/?]+\/resend-invite$/, async (route) => {
    resends.push(`${route.request().method()} ${new URL(route.request().url()).pathname} ${route.request().postData() ?? ''}`.trim())
    await route.fulfill(
      resend
        ? { status: resend.status, contentType: 'application/json', body: JSON.stringify({ code: resend.code }) }
        : { status: 201, contentType: 'application/json', body: answer('OWNER') },
    )
  })
  const sheet = await openTenantDetail(page, 'Autohaus Gruber')
  return { sheet, resends }
}

async function invite(page: Page, outcome: Outcome) {
  const { sheet } = await openInviteTenant(page, outcome)
  await sheet.getByLabel(T.invite.email).fill(EMAIL)
  await sheet.getByRole('button', { name: T.invite.submit }).click()
  const result = sheet.getByTestId('platform-tenant-invite-result')
  await expect(result).toBeInViewport()
  return result
}

const toasts = (page: Page) => page.locator('[data-sonner-toast]')

for (const viewport of [
  { name: '1280', width: 1280, height: 900 },
  { name: '375', width: 375, height: 812 },
]) {
  test.describe(`Platform invite outcome (${viewport.name}px)`, () => {
    test.beforeEach(async ({ page, context }) => {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
    })

    const scenarios = [
      {
        name: 'sent',
        outcome: { invitationStatus: 'INVITED', emailSent: true, inviteLink: LINK },
        headline: T.inviteResult.sent,
        detail: null,
        toastType: 'success',
      },
      {
        name: 'not-sent-link',
        outcome: { invitationStatus: 'INVITED', emailSent: false, inviteLink: LINK },
        headline: T.inviteResult.notSent,
        detail: null,
        toastType: 'warning',
      },
      {
        name: 'not-sent-no-link',
        outcome: { invitationStatus: 'INVITED', emailSent: false, inviteLink: null },
        headline: T.inviteResult.notSent,
        detail: T.inviteResult.noLink,
        toastType: 'warning',
      },
      {
        name: 'existing-account',
        outcome: { invitationStatus: 'ACCEPTED', emailSent: true, inviteLink: null },
        headline: T.inviteResult.existing,
        detail: T.inviteResult.noticeSent,
        toastType: 'success',
      },
      {
        name: 'existing-account-notice-failed',
        outcome: { invitationStatus: 'ACCEPTED', emailSent: false, inviteLink: null },
        headline: T.inviteResult.existing,
        detail: T.inviteResult.noticeNotSent,
        toastType: 'warning',
      },
    ] as const

    for (const scenario of scenarios) {
      test(`invite outcome: ${scenario.name}`, async ({ page }, testInfo) => {
        const errors = trackErrors(page)
        const result = await invite(page, scenario.outcome)

        await expect(result).toContainText(withEmail(scenario.headline))
        if (scenario.detail) await expect(result).toContainText(scenario.detail)
        await expect(toasts(page)).toHaveCount(1)
        await expect(toasts(page).first()).toHaveAttribute('data-type', scenario.toastType)
        await expect(toasts(page).first()).toHaveCSS('opacity', '1')

        const copy = result.getByRole('button', { name: T.inviteResult.copyLink })
        await expect(copy).toHaveCount(scenario.name === 'not-sent-link' ? 1 : 0)
        await testInfo.attach(`platform-invite-${scenario.name}-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
        if (scenario.name === 'not-sent-link') {
          expect((await copy.boundingBox())!.height).toBeGreaterThanOrEqual(44)
          await copy.click()
          await expect(toasts(page).filter({ hasText: T.inviteResult.copied })).toBeVisible()
          expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(LINK)
        }
        expect(errors).toEqual([])
      })
    }

    test('resend from the member list keeps the role and shows the link', async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      const { sheet, resends } = await openInviteTenant(page, {
        invitationStatus: 'INVITED',
        emailSent: false,
        inviteLink: LINK,
      })

      const member = sheet.getByTestId('platform-tenant-member')
      await expect(member).toContainText(T.members.invited)
      const button = member.getByRole('button', { name: T.members.resend })
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await button.click()

      await expect(sheet.getByTestId('platform-tenant-invite-result')).toContainText(withEmail(T.inviteResult.notSent))
      await expect(sheet.getByRole('textbox', { name: T.inviteResult.link })).toHaveValue(LINK)
      // No request body: the role cannot change.
      expect(resends).toEqual(['POST /api/platform/tenants/t1/members/m1/resend-invite'])
      await testInfo.attach(`platform-invite-resend-not-sent-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })

    test('a refused resend shows the reason and no outcome', async ({ page }, testInfo) => {
      const failure = { status: 409, code: 'TENANT_MEMBER_INVITE_NOT_PENDING' }
      const errors = trackErrors(page, { status: failure.status, urlSuffix: '/resend-invite' })
      const { sheet } = await openInviteTenant(
        page,
        { invitationStatus: 'INVITED', emailSent: false, inviteLink: null },
        failure,
      )

      await sheet.getByRole('button', { name: T.members.resend }).click()

      await expect(toasts(page)).toHaveCount(1)
      await expect(toasts(page).first()).toHaveAttribute('data-type', 'error')
      await expect(toasts(page).first()).toHaveCSS('opacity', '1')
      await expect(sheet.getByTestId('platform-tenant-invite-result')).toHaveCount(0)
      await testInfo.attach(`platform-invite-resend-refused-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(errors).toEqual([])
    })
  })
}
