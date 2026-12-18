import { test, expect, type Page, type Route } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'

/** AUT-1646: inviting a member names the address, offers the link, and the list shows "Eingeladen" until first sign-in. */
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const LINK = 'https://auth.example/reset?oobCode=abc'
const member = (id: string, name: string, invitationStatus: 'INVITED' | 'ACCEPTED') => ({
  id,
  tenantId: 'tenant-1',
  userId: `user-${id}`,
  email: `${name.toLowerCase()}@werkstatt.example`,
  firstName: name,
  lastName: 'Muster',
  role: 'TECH',
  isActive: true,
  invitationStatus,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})
const SITES = [
  { id: 'e2e-site-id', tenant_id: 'tenant-1', code: 'WIE', name: 'Wien', legal_entity_id: 'le-1', is_active: true },
  { id: 'site-graz', tenant_id: 'tenant-1', code: 'GRZ', name: 'Graz', legal_entity_id: 'le-1', is_active: true },
  { id: 'site-archived', tenant_id: 'tenant-1', code: 'OLD', name: 'Archiv', legal_entity_id: 'le-1', is_active: false },
]
const list = (data: unknown[]) => ({ data, meta: { total: data.length, page: 1, limit: 100, pageCount: 1 } })

/** Page errors, console errors and failed tenant-member calls; an intentional 422 is filtered by the caller. */
async function openTeam(page: Page, members: unknown[]) {
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    // The preview server answers unmocked background calls (sites, saved views) with 5xx; those are not this flow.
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) {
      problems.push(`console: ${message.text()}`)
    }
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/tenant-members') && response.status() >= 400) {
      problems.push(`http ${response.status()}: ${response.url()}`)
    }
  })
  await page.setViewportSize({ width: 375, height: 812 })
  await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members'), (route) => {
    if (route.request().method() === 'GET') return route.fulfill(json(list(members)))
    return route.fallback()
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/sites'), (route) =>
    route.request().method() === 'GET' ? route.fulfill(json(SITES)) : route.fallback(),
  )
  await page.route(/\/api\/tenant-members\/[^/]+\/sites$/, (route) =>
    route.request().method() === 'GET' ? route.fulfill(json({ siteIds: ['e2e-site-id'] })) : route.fallback(),
  )
  await new AutoCorePage(page, '').navigate('/settings/team')
  return problems
}

async function fillInvite(page: Page) {
  await page.getByRole('button', { name: '+ Mitglied' }).click()
  await page.getByLabel('E-Mail').fill('Neu.Mechaniker@Example.at')
  await page.getByRole('button', { name: 'Mitglied einladen' }).click()
}

test.describe('Mitglied einladen (AUT-1646)', () => {
  test('AUT-2637: WHEN the invite dialog is open THEN "Abbrechen" stands left of the submit button and closes it', async ({ page }, testInfo) => {
    const problems = await openTeam(page, [])
    await page.setViewportSize({ width: 1280, height: 812 })
    await page.getByRole('button', { name: '+ Mitglied' }).click()
    const dialog = page.getByRole('dialog')
    const cancel = dialog.getByRole('button', { name: 'Abbrechen', exact: true })
    const submit = dialog.getByRole('button', { name: 'Mitglied einladen' })
    await expect(cancel).toBeVisible()
    const cancelBox = (await cancel.boundingBox())!
    const submitBox = (await submit.boundingBox())!
    expect(cancelBox.x + cancelBox.width).toBeLessThanOrEqual(submitBox.x)
    await testInfo.attach('team-invite-cancel-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await cancel.click()
    await expect(dialog).toBeHidden()
    expect(problems).toEqual([])
  })

  test('sends exactly one invitation and names the address with a copy-link button', async ({ page }, testInfo) => {
    const problems = await openTeam(page, [member('m1', 'Anna', 'ACCEPTED')])
    const posts: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/invite'), (route: Route) => {
      posts.push(route.request().postDataJSON())
      return route.fulfill(
        json({ ...member('m2', 'Neu', 'INVITED'), email: 'neu.mechaniker@example.at', inviteLink: LINK, emailSent: true }, 201),
      )
    })

    await fillInvite(page)

    await expect(page.getByTestId('team-invite-success')).toContainText('Einladung an neu.mechaniker@example.at gesendet.')
    await expect(page.getByRole('button', { name: 'Link kopieren' })).toBeVisible()
    expect(posts).toEqual([{ email: 'neu.mechaniker@example.at', role: 'TECH', siteIds: ['e2e-site-id'] }])
    const copy = (await page.getByRole('button', { name: 'Link kopieren' }).boundingBox())!
    expect(copy.height, 'touch target').toBeGreaterThanOrEqual(44)
    await testInfo.attach('team-invite-success-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('says so when no email went out and still offers the link', async ({ page }, testInfo) => {
    const problems = await openTeam(page, [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/invite'), (route) =>
      route.fulfill(json({ ...member('m2', 'Neu', 'INVITED'), email: 'neu.mechaniker@example.at', inviteLink: LINK, emailSent: false }, 201)),
    )

    await fillInvite(page)

    await expect(page.getByTestId('team-invite-success')).toContainText('Keine E-Mail an neu.mechaniker@example.at versendet')
    await expect(page.getByRole('button', { name: 'Link kopieren' })).toBeVisible()
    await testInfo.attach('team-invite-no-email-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('an existing user is added without a link and without a misleading hint', async ({ page }, testInfo) => {
    const problems = await openTeam(page, [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/invite'), (route) =>
      route.fulfill(json({ ...member('m2', 'Neu', 'ACCEPTED'), email: 'neu.mechaniker@example.at', inviteLink: null, emailSent: false }, 201)),
    )

    await fillInvite(page)

    await expect(page.getByTestId('team-invite-success')).toContainText('neu.mechaniker@example.at wurde hinzugefügt.')
    await expect(page.getByTestId('team-invite-success')).not.toContainText('Link kopieren')
    await expect(page.getByRole('button', { name: 'Link kopieren' })).toHaveCount(0)
    await testInfo.attach('team-invite-existing-user-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('without a link and without mail the admin is told to resend', async ({ page }, testInfo) => {
    const problems = await openTeam(page, [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/invite'), (route) =>
      route.fulfill(json({ ...member('m2', 'Neu', 'INVITED'), email: 'neu.mechaniker@example.at', inviteLink: null, emailSent: false }, 201)),
    )

    await fillInvite(page)

    await expect(page.getByTestId('team-invite-success')).toContainText('Bitte die Einladung erneut senden.')
    await expect(page.getByRole('button', { name: 'Link kopieren' })).toHaveCount(0)
    await testInfo.attach('team-invite-no-link-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('list shows "Eingeladen" until first sign-in and lets the admin resend', async ({ page }, testInfo) => {
    const problems = await openTeam(page, [member('m1', 'Anna', 'ACCEPTED'), member('m2', 'Neu', 'INVITED')])
    const resends: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m2/resend-invite'), (route) => {
      resends.push(route.request().url())
      return route.fulfill(json({ ...member('m2', 'Neu', 'INVITED'), inviteLink: LINK, emailSent: true }, 201))
    })

    const rows = page.locator('[data-table-row="true"]')
    await expect(rows).toHaveCount(2)
    await expect(rows.nth(0)).not.toContainText('Eingeladen')
    await expect(rows.nth(1)).toContainText('Eingeladen')
    await testInfo.attach('team-list-invited-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await rows.nth(0).click()
    await expect(page.getByRole('button', { name: 'Einladung erneut senden' })).toHaveCount(0)
    await page.keyboard.press('Escape')

    await rows.nth(1).click()
    await page.getByRole('button', { name: 'Einladung erneut senden' }).click()
    await expect(page.getByTestId('team-invite-success')).toContainText('Einladung an neu@werkstatt.example gesendet.')
    expect(resends).toHaveLength(1)
    await testInfo.attach('team-invite-resent-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  for (const [width, height] of [[375, 812], [1280, 800]] as const) {
    test(`AUT-2613: status Aktiv/Eingeladen/Inaktiv and one sentence per role at ${width}px`, async ({ page }, testInfo) => {
      const problems = await openTeam(page, [
        member('m1', 'Anna', 'ACCEPTED'),
        member('m2', 'Neu', 'INVITED'),
        { ...member('m3', 'Karl', 'ACCEPTED'), isActive: false },
      ])
      await page.setViewportSize({ width, height })
      const rows = page.locator('[data-table-row="true"]')
      await expect(rows).toHaveCount(3)
      await expect(rows.nth(0)).toContainText('Aktiv')
      await expect(rows.nth(1)).toContainText('Eingeladen')
      await expect(rows.nth(2)).toContainText('Inaktiv')
      await testInfo.attach(`team-list-status-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await page.getByRole('button', { name: '+ Mitglied' }).click()
      const hints = page.getByTestId('team-invite-role-hints')
      await expect(hints.locator('li')).toHaveCount(4)
      await expect(hints).toContainText('Arbeitet Aufträge ab und bucht Zeiten.')
      await expect(hints).toContainText('Verwaltet Team, Einstellungen und alle Werkstattdaten.')
      const box = (await hints.boundingBox())!
      expect(box.x + box.width, 'no horizontal overflow').toBeLessThanOrEqual(width)
      await testInfo.attach(`team-invite-role-hints-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(problems).toEqual([])
    })
  }

  for (const width of [375, 1280]) {
    test(`an open invitation answers 409 with a German hint and "Erneut senden" (AUT-2604, ${width}px)`, async ({ page }, testInfo) => {
      const problems = await openTeam(page, [{ ...member('m2', 'Neu', 'INVITED'), email: 'neu.mechaniker@example.at' }])
      await page.setViewportSize({ width, height: 812 })
      const resends: string[] = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/invite'), (route) =>
        route.fulfill(
          json({ statusCode: 409, code: 'INVITATION_PENDING', message: 'x', params: { memberId: 'm2' } }, 409),
        ),
      )
      await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m2/resend-invite'), (route) => {
        resends.push(route.request().url())
        return route.fulfill(json({ ...member('m2', 'Neu', 'INVITED'), email: 'neu.mechaniker@example.at', inviteLink: LINK, emailSent: true }, 201))
      })

      await fillInvite(page)

      const hint = page.getByTestId('team-invite-pending')
      await expect(hint).toContainText('Einladung läuft noch')
      const resend = hint.getByRole('button', { name: 'Erneut senden' })
      expect((await resend.boundingBox())!.height, 'touch target').toBeGreaterThanOrEqual(44)
      await testInfo.attach(`team-invite-pending-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })

      await resend.click()
      await expect(page.getByTestId('team-invite-success')).toContainText('Einladung an neu.mechaniker@example.at gesendet.')
      expect(resends).toHaveLength(1)
      await testInfo.attach(`team-invite-pending-resent-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      // The intended 409 is the only tenant-members failure.
      expect(problems.filter((problem) => !problem.startsWith('http 409'))).toEqual([])
    })
  }

  test('invites with two sites, the active one preselected (AUT-1647)', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const problems = await openTeam(page, [])
    const posts: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/invite'), (route: Route) => {
      posts.push(route.request().postDataJSON())
      return route.fulfill(
        json({ ...member('m2', 'Neu', 'INVITED'), email: 'neu.mechaniker@example.at', inviteLink: LINK, emailSent: true }, 201),
      )
    })

    await page.getByRole('button', { name: '+ Mitglied' }).click()
    await page.getByLabel('E-Mail').fill('neu.mechaniker@example.at')
    await expect(page.getByRole('checkbox', { name: 'Wien' })).toBeChecked()
    await page.getByRole('checkbox', { name: 'Graz' }).click()
    await expect(page.getByRole('checkbox', { name: 'Graz' })).toBeChecked()
    const row = (await page.getByRole('checkbox', { name: 'Graz' }).locator('xpath=ancestor::li').boundingBox())!
    expect(row.height, 'touch target').toBeGreaterThanOrEqual(44)
    await testInfo.attach('team-invite-sites-selected-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('button', { name: 'Mitglied einladen' }).click()
    await expect(page.getByTestId('team-invite-success')).toBeVisible()
    expect(posts).toEqual([{ email: 'neu.mechaniker@example.at', role: 'TECH', siteIds: ['e2e-site-id', 'site-graz'] }])
    expect(problems).toEqual([])
  })

  test('member details show the sites and add or remove one (AUT-1647)', { tag: ['@golden-auth'] }, async ({ page }, testInfo) => {
    const problems = await openTeam(page, [member('m1', 'Anna', 'ACCEPTED')])
    let siteIds = ['e2e-site-id', 'site-archived']
    const puts: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m1/sites'), (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON() as { siteIds: string[] }
        puts.push(body)
        siteIds = body.siteIds
      }
      return route.fulfill(json({ siteIds }))
    })

    await page.locator('[data-table-row="true"]').first().click()
    await expect(page.getByRole('checkbox', { name: 'Wien' })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: 'Graz' })).not.toBeChecked()
    await expect(page.getByRole('checkbox', { name: 'Archiv' })).toHaveCount(0)
    await testInfo.attach('team-member-sites-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    await page.getByRole('checkbox', { name: 'Graz' }).click()
    await expect(page.getByRole('checkbox', { name: 'Graz' })).toBeChecked()
    await page.getByRole('checkbox', { name: 'Wien' }).click()
    await expect(page.getByRole('checkbox', { name: 'Wien' })).not.toBeChecked()
    expect(puts).toEqual([{ siteIds: ['e2e-site-id', 'site-archived', 'site-graz'] }, { siteIds: ['site-archived', 'site-graz'] }])
    await testInfo.attach('team-member-sites-changed-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('member sites that fail to save show an error toast and keep the old selection (AUT-1647)', async ({ page }, testInfo) => {
    await openTeam(page, [member('m1', 'Anna', 'ACCEPTED')])
    await page.route(AutoCorePage.apiRouteMatcher('/api/tenant-members/m1/sites'), (route) =>
      route.request().method() === 'PUT'
        ? route.fulfill(json({ statusCode: 422, code: 'HTTP_422', message: 'x' }, 422))
        : route.fulfill(json({ siteIds: ['e2e-site-id'] })),
    )

    await page.locator('[data-table-row="true"]').first().click()
    await page.getByRole('checkbox', { name: 'Graz' }).click()

    await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'Graz' })).not.toBeChecked()
    await testInfo.attach('team-member-sites-error-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
