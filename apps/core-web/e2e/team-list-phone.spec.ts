import { test, expect } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'

/** AUT-768: the Einstellungen > Team list on a phone shows who is who: name and e-mail as title, role below. */
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
const member = (id: string, firstName: string, lastName: string, role: string) => ({
  id,
  tenantId: 'tenant-1',
  userId: `user-${id}`,
  email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@werkstatt.example`,
  firstName,
  lastName,
  role,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

test.describe('Team list on a phone (AUT-768)', () => {
  for (const width of [375]) {
    test(`rows show name, e-mail and role at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 })
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
        route.fulfill(json({ data: [member('m1', 'Anna', 'Muster', 'ADMIN'), { ...member('m2', 'Tim', 'Techniker', 'TECH'), isActive: false }], meta: { total: 2, page: 1, limit: 100, pageCount: 1 } })),
      )
      await new AutoCorePage(page, '').navigate('/settings/team')

      const rows = page.locator('[data-table-row="true"]')
      await expect(rows).toHaveCount(2)
      await expect(rows.first()).toContainText('Anna Muster')
      await expect(rows.first()).toContainText('anna.muster@werkstatt.example')
      await expect(rows.first()).toContainText('Administrator')
      // AUT-2613: active members show their status.
      await expect(rows.first()).toContainText('Aktiv')
      // Title above, role below it (not swapped), and the status badge on an inactive row does not touch the list border.
      const role = (await rows.first().getByText('Administrator', { exact: true }).boundingBox())!
      const nameBox = (await rows.first().getByText('Anna Muster').boundingBox())!
      expect(role.y).toBeGreaterThan(nameBox.y)
      await expect(rows.nth(1)).toContainText('Tim Techniker')
      await expect(rows.nth(1)).toContainText('Inaktiv')
      const second = (await rows.nth(1).boundingBox())!
      const badge = (await rows.nth(1).getByText('Inaktiv').boundingBox())!
      expect(second.x + second.width - (badge.x + badge.width), 'space right of the status badge').toBeGreaterThanOrEqual(10)
      await expectNoPageScroll(page)
    })
  }

  test('a long name and a long e-mail are both shown in full', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const long = { ...member('m4', 'Maximiliane Alexandra', 'Musterfrau-Hochgebirgsstraße', 'ADMIN'), email: 'maximiliane.alexandra.musterfrau.hochgebirgsstrasse@werkstatt-gruppe.example' }
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
      route.fulfill(json({ data: [long], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
    )
    await new AutoCorePage(page, '').navigate('/settings/team')

    const row = page.locator('[data-table-row="true"]').first()
    await expect(row).toBeVisible()
    const email = row.getByText(long.email)
    await expect(email).toBeVisible()
    // Neither the name nor the e-mail is clipped or runs past the row.
    expect(await email.evaluate((node) => node.scrollWidth - node.clientWidth), 'e-mail clipped').toBeLessThanOrEqual(0)
    const title = row.getByText('Maximiliane Alexandra Musterfrau-Hochgebirgsstraße').locator('xpath=ancestor::div[1]/..')
    expect(await title.evaluate((node) => node.scrollHeight - node.clientHeight), 'title clipped').toBeLessThanOrEqual(0)
    await expectNoPageScroll(page)
  })

  test('a member without a name shows the e-mail once', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) =>
      route.fulfill(json({ data: [{ ...member('m3', 'Nameless', 'Person', 'SALES'), firstName: null, lastName: null, email: 'invited@werkstatt.example' }], meta: { total: 1, page: 1, limit: 100, pageCount: 1 } })),
    )
    await new AutoCorePage(page, '').navigate('/settings/team')
    await expect(page.locator('[data-table-row="true"]').first()).toBeVisible()
    await expect(page.getByText('invited@werkstatt.example')).toHaveCount(1)
  })
})
