import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }

/** AUT-2214: OWNER/ADMIN set the push events per role and see per person who has a device and which events apply. */
const t = deSettings.notifications
const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type RoleDefault = { role: string; enabledEvents: string[] }

/** Page errors, app console errors and failed or 4xx/5xx push calls; unmocked shell endpoints answer 502 in the smoke harness, so only push calls count. */
function watchPushErrors(page: Page, allow: (url: string, status: number) => boolean = () => false) {
  const problems: string[] = []
  const isPush = (url: string) => url.includes('/push/')
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) problems.push(`console: ${message.text()}`)
  })
  page.on('requestfailed', (request) => {
    if (isPush(request.url())) problems.push(`failed: ${request.url()}`)
  })
  page.on('response', (response) => {
    const status = response.status()
    if (isPush(response.url()) && status >= 400 && !allow(response.url(), status)) problems.push(`${status}: ${response.url()}`)
  })
  return problems
}

async function mockNotifications(
  page: Page,
  options: { teamStatus?: number; team?: unknown[]; personalEvents?: string[] } = {},
) {
  const state = {
    defaults: [
      { role: 'SERVICE_ADVISOR', enabledEvents: [] },
      { role: 'PARTS_CLERK', enabledEvents: [] },
      { role: 'MECHANIC', enabledEvents: [] },
    ] as RoleDefault[],
    saves: [] as RoleDefault[],
    adminCalls: 0,
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/devices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), (route) =>
    route.fulfill(json({ enabledEvents: options.personalEvents ?? [], quietStartMin: null, quietEndMin: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/push/role-defaults'), (route) => {
    state.adminCalls += 1
    return route.fulfill(json(state.defaults))
  })
  await page.route(AutoCorePage.apiRouteMatcher(/\/api\/v1\/push\/role-defaults\/[A-Z_]+$/), async (route) => {
    const role = route.request().url().split('/').pop() as string
    const body = route.request().postDataJSON() as { enabledEvents: string[] }
    const saved = { role, enabledEvents: body.enabledEvents }
    state.saves.push(saved)
    state.defaults = state.defaults.map((entry) => (entry.role === role ? saved : entry))
    await route.fulfill(json(saved))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/push/team'), (route) => {
    state.adminCalls += 1
    if (options.teamStatus && options.teamStatus >= 400) return route.fulfill(json({ message: 'Server error' }, options.teamStatus))
    return route.fulfill(
      json(
        options.team ?? [
          { employeeId: 'e1', name: 'Anna Berger', role: 'SERVICE_ADVISOR', deviceRegistered: true, activeEvents: ['CUSTOMER_ESTIMATE_DECIDED'], source: 'ROLE_DEFAULT' },
          { employeeId: 'e2', name: 'Bernd Huber', role: 'PARTS_CLERK', deviceRegistered: false, activeEvents: [], source: 'PERSONAL' },
        ],
      ),
    )
  })
  return state
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

test.describe('Notification defaults per role (AUT-2214)', () => {
  test('WHEN an admin sets a default for advisors THEN it is saved and the checkbox stays on', async ({ page }, testInfo) => {
    const problems = watchPushErrors(page)
    const state = await mockNotifications(page)
    for (const [width, height] of [[1280, 900], [375, 812]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/settings/notifications')
      const heading = page.getByText(t.defaults.title, { exact: true })
      await expect(heading).toBeVisible()

      const group = page.getByRole('group', { name: 'Serviceberater' })
      const box = group.getByRole('checkbox', { name: t.events.CUSTOMER_ESTIMATE_DECIDED.label })
      if (await box.isChecked()) {
        await box.click()
        await expect(box).not.toBeChecked()
      }
      await box.click()
      await expect(box).toBeChecked()
      expect(state.saves.at(-1)).toEqual({ role: 'SERVICE_ADVISOR', enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED'] })
      await expectNoOverflow(page)
      await testInfo.attach(`notification-defaults-saved-de-${width}`, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    }
    expect(problems).toEqual([])
  })

  test('WHEN an admin opens the page THEN the team shows device status and active events per person', async ({ page }, testInfo) => {
    const problems = watchPushErrors(page)
    await mockNotifications(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/notifications')

    const list = page.getByRole('list', { name: t.team.title })
    await expect(list.getByText('Anna Berger')).toBeVisible()
    await expect(list.getByText(t.team.deviceYes)).toBeVisible()
    await expect(list.getByText(t.team.deviceNo)).toBeVisible()
    await expect(list.getByText(new RegExp(t.team.roleDefault))).toBeVisible()
    await expect(list.getByText(new RegExp(t.team.personal))).toBeVisible()
    await expectNoOverflow(page)
    await testInfo.attach('notification-team-overview-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN the team overview fails THEN an error shows', async ({ page }, testInfo) => {
    const problems = watchPushErrors(page, (url, status) => url.endsWith('/push/team') && status === 500)
    await mockNotifications(page, { teamStatus: 500 })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/settings/notifications')

    await expect(page.getByRole('alert').filter({ hasText: t.team.loadFailed })).toBeVisible()
    await testInfo.attach('notification-team-error-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN nobody has access yet THEN the team shows the empty state', async ({ page }, testInfo) => {
    const problems = watchPushErrors(page)
    await mockNotifications(page, { team: [] })
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('/settings/notifications')

    await expect(page.getByText(t.team.empty)).toBeVisible()
    await testInfo.attach('notification-team-empty-de-1280', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN a non-admin opens the page THEN defaults and team are not offered and not requested', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    const problems = watchPushErrors(page)
    const state = await mockNotifications(page)
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/notifications')

    await expect(page.getByText(t.events.title, { exact: true })).toBeVisible()
    await expect(page.getByText(t.defaults.title, { exact: true })).toHaveCount(0)
    await expect(page.getByText(t.team.title, { exact: true })).toHaveCount(0)
    expect(state.adminCalls).toBe(0)
    await testInfo.attach('notification-defaults-hidden-sales-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(problems).toEqual([])
  })

  test('WHEN a user who never chose opens the page THEN the role default is preselected under Ereignisse', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
    const problems = watchPushErrors(page)
    // The API answers /me/push/preferences with the role default for someone who never saved their own choice.
    await mockNotifications(page, { personalEvents: ['CUSTOMER_ESTIMATE_DECIDED'] })
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/notifications')

    await expect(page.getByText(t.events.title, { exact: true })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: t.events.CUSTOMER_ESTIMATE_DECIDED.label })).toBeChecked()
    await expect(page.getByText(t.defaults.title, { exact: true })).toHaveCount(0)
    await expectNoOverflow(page)
    await testInfo.attach('notification-defaults-inherited-sales-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
    expect(problems).toEqual([])
  })
})
