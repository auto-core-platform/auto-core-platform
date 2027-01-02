import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { expectNoPageScroll } from './utils/phone-layout'
import { mockTenantRoleReads } from './utils/tenant-role-mocks'

/** AUT-1644: Team sheet protects against self-lockout and owner escalation (mock auth: testauto@auto.core.at, ADMIN). */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const member = (id: string, email: string, firstName: string, role: string) => ({
  id,
  tenantId: 'tenant-1',
  userId: `user-${id}`,
  email,
  firstName,
  lastName: 'Test',
  role,
  isActive: true,
  canCollectPayment: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const members = [
  member('m-self', 'testauto@auto.core.at', 'Selma', 'ADMIN'),
  member('m-owner', 'chef@werkstatt.example', 'Chef', 'OWNER'),
  member('m-tech', 'tim@werkstatt.example', 'Tim', 'TECH'),
  member('m-sales', 'sara@werkstatt.example', 'Sara', 'SALES'),
]

async function openTeam(page: Page, width = 375) {
  await page.setViewportSize({ width, height: 812 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
    route.fulfill(json({ data: members, meta: { total: 4, page: 1, limit: 100, pageCount: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) => route.fulfill(json([])))
  await page.route(/\/api\/tenant-members\/[^/]+\/sites$/, (route) => route.fulfill(json({ siteIds: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json({ data: [] })))
  await mockTenantRoleReads(page)
  await new AutoCorePage(page, '').navigate('/settings/team')
}

/** The single-role change sits below the role set (AUT-871). */
async function openRoleReplace(page: Page) {
  await page.getByRole('dialog').getByText('Rolle ersetzen').click()
}

async function openRow(page: Page, name: string) {
  await page.locator('[data-table-row="true"]').filter({ hasText: name }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
}

test.describe('Team member protection (AUT-1644)', () => {
  test('own account: role and deactivate are locked with an explanation', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openTeam(page)
    await openRow(page, 'Selma Test')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Mandantenrolle des Mitglieds')).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Mitglied deaktivieren' })).toBeDisabled()
    await expect(dialog.getByTestId('team-member-lock-hint')).toHaveText('Eigene Rolle kann nur ein anderer Admin ändern.')
    await expectNoPageScroll(page)
    await testInfo.attach('team-self-locked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('an admin cannot change an owner', async ({ page }, testInfo) => {
    await openTeam(page)
    await openRow(page, 'Chef Test')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByLabel('Mandantenrolle des Mitglieds')).toBeDisabled()
    await expect(dialog.getByRole('button', { name: 'Mitglied deaktivieren' })).toBeDisabled()
    await expect(dialog.getByTestId('team-member-lock-hint')).toHaveText('Nur ein Inhaber ändert einen Inhaber.')
    await testInfo.attach('team-owner-locked-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('an admin is not offered Inhaber in the role select', async ({ page }, testInfo) => {
    await openTeam(page)
    await openRow(page, 'Tim Test')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Mitglied deaktivieren' })).toBeEnabled()
    await openRoleReplace(page)
    await dialog.getByLabel('Mandantenrolle des Mitglieds').click()
    await expect(page.getByRole('option', { name: 'Administrator' })).toBeVisible()
    await expect(page.getByRole('option', { name: 'Inhaber' })).toHaveCount(0)
    await testInfo.attach('team-role-options-no-owner-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('the API refusing the last admin shows the translated message', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    await openTeam(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m-tech'), (route) =>
      route.fulfill(
        json(
          { statusCode: 409, code: 'TENANT_MEMBER_LAST_ADMIN', message: 'The last active admin cannot be changed or removed.' },
          409,
        ),
      ),
    )
    await openRow(page, 'Tim Test')
    await page.getByRole('dialog').getByRole('button', { name: 'Mitglied deaktivieren' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Deaktivieren' }).click()

    await expect(page.getByText('Der letzte aktive Administrator kann nicht geändert oder entfernt werden.')).toBeVisible()
    await testInfo.attach('team-last-admin-refused-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-1645: a role change needs "Rolle speichern" and a confirmation; cancel changes nothing', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openTeam(page)
    const patches: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m-tech'), (route) => {
      patches.push(route.request().postDataJSON())
      return route.fulfill(json({ ...members[2], role: 'ADMIN' }))
    })
    await openRow(page, 'Tim Test')
    const sheet = page.getByRole('dialog')
    await openRoleReplace(page)
    await sheet.getByLabel('Mandantenrolle des Mitglieds').click()
    await page.getByRole('option', { name: 'Administrator' }).click()
    expect(patches).toEqual([])
    await sheet.getByRole('button', { name: 'Rolle speichern' }).click()

    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('Tim Test wechselt von')
    await testInfo.attach('team-role-change-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: 'Abbrechen' }).click()
    expect(patches).toEqual([])

    await sheet.getByRole('button', { name: 'Rolle speichern' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Rolle ändern' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toEqual({ role: 'ADMIN' })
    expect(errors).toEqual([])
  })

  test('AUT-1645: deactivate asks with the name first; cancel changes nothing', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openTeam(page)
    const patches: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m-tech'), (route) => {
      patches.push(route.request().postDataJSON())
      return route.fulfill(json({ ...members[2], isActive: false }))
    })
    await openRow(page, 'Tim Test')
    await page.getByRole('dialog').getByRole('button', { name: 'Mitglied deaktivieren' }).click()
    const confirm = page.getByRole('alertdialog')
    await expect(confirm).toContainText('Tim Test deaktivieren?')
    await testInfo.attach('team-deactivate-confirm-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await confirm.getByRole('button', { name: 'Abbrechen' }).click()
    expect(patches).toEqual([])
    await page.getByRole('dialog').getByRole('button', { name: 'Mitglied deaktivieren' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Deaktivieren' }).click()
    await expect.poll(() => patches.length).toBe(1)
    expect(patches[0]).toEqual({ isActive: false })
    expect(errors).toEqual([])
  })
})

test.describe('Payment right for sales members (AUT-3326)', () => {
  test('WHEN the admin ticks "Darf kassieren" THEN the right is saved and stays ticked', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openTeam(page)
    const patches: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m-sales'), (route) => {
      patches.push(route.request().postDataJSON())
      return route.fulfill(json({ ...members[3], canCollectPayment: true }))
    })
    await openRow(page, 'Sara Test')

    const checkbox = page.getByRole('dialog').getByRole('checkbox', { name: 'Darf kassieren' })
    await expect(checkbox).not.toBeChecked()
    await expectNoPageScroll(page)
    await checkbox.click()

    await expect(checkbox).toBeChecked()
    await expect(page.getByText('Kassierrecht gespeichert')).toBeVisible()
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    expect(patches).toEqual([{ canCollectPayment: true }])
    await testInfo.attach('aut-3326-payment-right-granted-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  test('WHEN saving the right fails THEN the box stays empty and the message shows', async ({ page }, testInfo) => {
    await openTeam(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m-sales'), (route) =>
      route.fulfill(json({ statusCode: 500, message: 'Internal server error' }, 500)),
    )
    await openRow(page, 'Sara Test')

    const checkbox = page.getByRole('dialog').getByRole('checkbox', { name: 'Darf kassieren' })
    await checkbox.click()

    const toast = page.locator('[data-sonner-toast]')
    await expect(toast).toContainText('Ein unerwarteter Fehler ist aufgetreten.')
    await expect(checkbox).not.toBeChecked()
    // The toast fades in; wait for it so the screenshot is readable.
    await expect(toast).toHaveCSS('opacity', '1')
    await testInfo.attach('aut-3326-payment-right-failed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the admin opens a mechanic THEN there is no payment right to grant', async ({ page }, testInfo) => {
    await openTeam(page)
    await openRow(page, 'Tim Test')

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('button', { name: 'Mitglied deaktivieren' })).toBeVisible()
    await expect(dialog.getByRole('checkbox', { name: 'Darf kassieren' })).toHaveCount(0)
    await testInfo.attach('aut-3326-mechanic-no-payment-right-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('API keys of a locked person (AUT-3522)', () => {
  const key = {
    id: '5b1c2d3e-4f50-4a61-8b72-9c83d4e5f601',
    name: 'Warehouse BI',
    keyPrefix: 'acp_live_3f9a2c1b',
    scopes: ['stock:read'],
    status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00.000Z',
    createdByEmail: 'tim@werkstatt.example',
    createdByUserId: 'user-m-tech',
    createdByDeactivated: false,
    lastUsedAt: null,
    expiresAt: null,
    revokedAt: null,
  }

  test('WHEN the admin deactivates a person with a key THEN a hint leads to the marked key', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await openTeam(page)
    let deactivated = false
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-api-keys'), (route) =>
      route.fulfill(json({ data: [{ ...key, createdByDeactivated: deactivated }] })),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m-tech'), (route) => {
      deactivated = true
      return route.fulfill(json({ ...members[2], isActive: false }))
    })

    await openRow(page, 'Tim Test')
    await page.getByRole('dialog').getByRole('button', { name: 'Mitglied deaktivieren' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Deaktivieren' }).click()

    const hint = page.getByTestId('team-member-api-keys')
    await expect(hint).toContainText('Diese Person hat 1 aktiven API-Schlüssel angelegt.')
    await hint.scrollIntoViewIfNeeded()
    await expect(hint).toBeInViewport({ ratio: 1 })
    await expect(page.locator('[data-sonner-toast]')).toHaveCSS('opacity', '1')
    await testInfo.attach('aut-3522-deactivated-key-hint-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await hint.getByRole('link', { name: 'Jetzt prüfen' }).click()

    await expect(page).toHaveURL(/\/settings\/api-keys$/)
    const creator = page.getByText('Angelegt von tim@werkstatt.example (gesperrt)')
    await expect(creator).toBeInViewport({ ratio: 1 })
    await testInfo.attach('aut-3522-key-of-locked-person-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })
})
