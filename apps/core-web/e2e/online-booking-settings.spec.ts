import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockFinanceSettings, createMockListResponse } from './utils/mock-factories'

type MockType = {
  id: string
  name: string
  defaultDurationMinutes: number
  isOnlineBookable: boolean
  requiredBayKind?: string | null
  isActive: boolean
  sortOrder: number
}

const SLUG = 'werkstatt-ab12cd'

async function mockSettingsBootstrap(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockFinanceSettings()) })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/revenue-groups'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) })
  })
}

async function mockOnlineBooking(
  page: Page,
  options: {
    enabled: boolean
    types?: MockType[]
    emailDeliveryAvailable?: boolean
    openRequestCount?: number
    grazLink?: boolean
    slugTaken?: boolean
  },
) {
  const state = {
    slug: SLUG,
    enabled: options.enabled,
    types: [...(options.types ?? [])],
    openRequestCount: options.openRequestCount ?? 0,
    rules: { minLeadHours: 24, maxDaysAhead: 42, dailyOnlineCap: 4, onlineSharePercent: 50, holdTtlHours: 24 },
    grazLink: options.grazLink ?? true,
    patches: [] as Record<string, unknown>[],
  }
  // The menu counter (AUT-1885) asks for the open-request summary on every page.
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/requests/summary'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ count: state.enabled ? state.openRequestCount : 0, nextExpiresAt: null }),
    })
  })
  // AUT-3782: the retention card shows only until the first deletion is approved.
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/retention'), async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ approvedAt: '2026-12-01T00:00:00.000Z', toDelete: 0, toAnonymize: 0, unverifiedDays: 7, decidedDays: 90 }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/settings'), async (route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { enabled?: boolean; publicSlug?: string; createLink?: boolean }
      state.patches.push(body)
      if (body.createLink) state.grazLink = true
      if (body.publicSlug !== undefined) {
        if (options.slugTaken) {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({ code: 'ONLINE_BOOKING_SLUG_TAKEN', message: 'This booking link is already in use.' }),
          })
          return
        }
        state.slug = body.publicSlug
      }
      Object.assign(state.rules, Object.fromEntries(Object.entries(body).filter(([key]) => key in state.rules)))
      if (body.enabled !== undefined) state.enabled = body.enabled
      if (body.enabled === false) state.openRequestCount = 0
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        enabled: state.enabled,
        openRequestCount: state.enabled ? state.openRequestCount : 0,
        siteId: state.enabled ? 'e2e-site-id' : null,
        siteName: state.enabled ? 'Graz' : null,
        publicSlug: state.enabled && state.grazLink ? state.slug : null,
        sites: state.enabled
          ? [
              { siteId: 'e2e-site-id', name: 'Graz', publicSlug: state.grazLink ? state.slug : null, isActive: true },
              { siteId: 'e2e-site-wien', name: 'Wien', publicSlug: 'wien-ab12cd', isActive: false },
            ]
          : [],
        emailDeliveryAvailable: options.emailDeliveryAvailable ?? true,
        slotMinutes: state.enabled ? 30 : null,
        rules: state.enabled ? state.rules : null,
      }),
    })
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/online-booking/appointment-types'), async (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Omit<MockType, 'id' | 'isActive' | 'sortOrder'>
      const created: MockType = { ...body, id: `type-${state.types.length + 1}`, isActive: true, sortOrder: state.types.length }
      state.types.push(created)
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(created) })
      return
    }
    if (!state.enabled) {
      await route.fulfill({
        status: 403,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Online booking is not enabled for this tenant.', code: 'ONLINE_BOOKING_DISABLED' }),
      })
      return
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(state.types) })
  })
  return state
}

async function setFlags(page: Page, flags: { enabled: boolean; role?: string }) {
  await page.addInitScript(({ enabled, role }) => {
    window.localStorage.setItem('e2e-online-booking-enabled', enabled ? 'true' : 'false')
    if (role) window.localStorage.setItem('e2e-active-role', role)
  }, flags)
}

/**
 * Collects page errors, failed requests and failing online-booking calls. Unmocked shell endpoints answer 502 in this
 * mocked suite, so only the endpoints of this feature are judged here; the full-stack flow covers the whole page.
 */
function watchBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('requestfailed', (request) => {
    // The list request in flight is aborted when switching off unmounts the card; that is not an error.
    if (request.failure()?.errorText === 'net::ERR_ABORTED') return
    errors.push(`requestfailed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.url().includes('/api/online-booking') && response.status() >= 400) {
      errors.push(`${response.status()}: ${response.url()}`)
    }
  })
  return errors
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

async function expectNoOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
  expect(overflow).toBe(false)
}

async function expectTapTarget(locator: ReturnType<Page['getByRole']>) {
  const box = await locator.boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(43.5)
}

const type57a: MockType = {
  id: 'type-1',
  name: '§57a-Begutachtung',
  defaultDurationMinutes: 60,
  isOnlineBookable: true,
  isActive: true,
  sortOrder: 0,
}

test.describe('Online booking settings (AUT-1147)', () => {

  test('Scenario 3: WHEN the flag is turned on THEN slug and types show, and turning it off hides them again', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: false })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: false, types: [type57a] })

    for (const [width, height] of [[1280, 800], [375, 812]] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/settings/online-booking')
      const toggle = page.getByRole('checkbox', { name: 'Online-Buchung aktiv' })
      await expect(toggle).toBeVisible()
      if (await toggle.isChecked()) {
        await toggle.click()
        await page.getByRole('button', { name: 'Ausschalten', exact: true }).click()
        await expect(page.getByTestId('online-booking-link')).toHaveCount(0)
      }

      await toggle.click()
      await expect(page.getByTestId('online-booking-link-value')).toContainText(`/book/${SLUG}`)
      await expect(page.getByText('Online-Buchung eingeschaltet.')).toBeVisible()
      await expect(page.getByText('§57a-Begutachtung')).toBeVisible()
      const openLink = page.getByRole('link', { name: 'Buchungsseite öffnen' })
      await expect(openLink).toHaveAttribute('href', new RegExp(`/book/${SLUG}$`))
      await expect(openLink).toHaveAttribute('target', '_blank')
      await expectNoOverflow(page)
      if (width === 375) {
        await expectTapTarget(openLink)
        await expectTapTarget(page.getByRole('button', { name: 'Link kopieren' }))
        await expectTapTarget(page.getByRole('button', { name: 'Terminart', exact: true }))
        await expectTapTarget(page.getByRole('button', { name: 'Terminart bearbeiten' }))
      }
      await attach(page, testInfo, `online-booking-on-de-${width}`)

      await toggle.click()
      await page.getByRole('button', { name: 'Ausschalten', exact: true }).click()
      await expect(page.getByTestId('online-booking-link')).toHaveCount(0)
      await expect(page.getByTestId('online-booking-types')).toHaveCount(0)
      await expect(page.getByText('Online-Buchung ausgeschaltet.', { exact: true })).toBeVisible()
      await expect(page.getByText('Online-Buchung eingeschaltet.')).toHaveCount(0)
      await attach(page, testInfo, `online-booking-toggled-off-de-${width}`)
    }
  })

  for (const [lang, width, title, confirm, cancel, toastText] of [
    ['de', 375, 'Online-Buchung ausschalten?', 'Ausschalten und absagen', 'Abbrechen', 'Online-Buchung ausgeschaltet. 2 Anfragen abgesagt.'],
    ['en', 375, 'Turn off online booking?', 'Turn off and cancel', 'Cancel', 'Online booking turned off. 2 requests cancelled.'],
  ] as const) {
    test(`AUT-1877: WHEN online booking is switched off with open requests THEN the count is asked first (${lang})`, async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true })
      if (lang === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
      await mockSettingsBootstrap(page)
      await mockOnlineBooking(page, { enabled: true, types: [type57a], openRequestCount: 2 })
      const errors = watchBrowserErrors(page)

      await page.setViewportSize({ width, height: 812 })
      await page.goto('/settings/online-booking')
      const toggle = page.getByRole('checkbox', { name: lang === 'de' ? 'Online-Buchung aktiv' : 'Online booking on' })
      await toggle.click()

      const dialog = page.getByTestId('online-booking-disable-dialog')
      await expect(dialog.getByRole('heading', { name: title })).toBeVisible()
      await expect(dialog).toContainText('2')
      await expectNoOverflow(page)
      await attach(page, testInfo, `online-booking-disable-confirm-${lang}-${width}`)

      await dialog.getByRole('button', { name: cancel, exact: true }).click()
      await expect(toggle).toBeChecked()
      await toggle.click()
      const confirmButton = dialog.getByRole('button', { name: confirm })
      if (width === 375) await expectTapTarget(confirmButton)
      const typeRequestsAfterConfirm: string[] = []
      page.on('request', (request) => {
        if (request.url().includes('/api/online-booking/appointment-types')) typeRequestsAfterConfirm.push(request.url())
      })
      await confirmButton.click()
      await expect(page.getByTestId('online-booking-link')).toHaveCount(0)
      await expect(toggle).not.toBeChecked()
      await expect(page.getByText(toastText)).toBeVisible()
      await page.waitForLoadState('networkidle')
      expect(typeRequestsAfterConfirm).toEqual([])
      expect(errors).toEqual([])
      await attach(page, testInfo, `online-booking-disabled-after-confirm-${lang}-${width}`)
    })
  }

  for (const [openRequestCount, destructive] of [[2, true], [0, false]] as const) {
    test(`AUT-2637: WHEN online booking is switched off with ${openRequestCount} open requests THEN the confirm button is ${destructive ? 'red' : 'not red'}`, async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true })
      await mockSettingsBootstrap(page)
      await mockOnlineBooking(page, { enabled: true, types: [type57a], openRequestCount })
      await page.setViewportSize({ width: 375, height: 812 })
      await page.goto('/settings/online-booking')
      await page.getByRole('checkbox', { name: 'Online-Buchung aktiv' }).click()
      const dialog = page.getByTestId('online-booking-disable-dialog')
      const confirm = dialog.getByRole('button', { name: destructive ? 'Ausschalten und absagen' : 'Ausschalten', exact: true })
      await expect(confirm).toBeVisible()
      const background = await confirm.evaluate((node) => getComputedStyle(node).backgroundColor)
      const reference = await page.evaluate(() => {
        const probe = document.createElement('div')
        probe.className = 'bg-destructive'
        document.body.appendChild(probe)
        const color = getComputedStyle(probe).backgroundColor
        probe.remove()
        return color
      })
      if (destructive) expect(background).toBe(reference)
      else expect(background).not.toBe(reference)
      await attach(page, testInfo, `online-booking-disable-${destructive ? 'destructive' : 'plain'}-de-375`)
    })
  }

  test('AUT-2183: WHEN "Autohaus Müller" is typed THEN it becomes a slug with preview, and changing it asks first', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true })
    await mockSettingsBootstrap(page)
    const state = await mockOnlineBooking(page, { enabled: true, types: [type57a] })
    const errors = watchBrowserErrors(page)

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    const input = page.getByLabel('Kennung')
    await input.fill('Autohaus Müller')
    await expect(input).toHaveValue('autohaus-mueller')
    await expect(page.getByTestId('online-booking-link-preview')).toContainText('/book/autohaus-mueller')
    await expect(page.getByText('Erlaubt: a–z, 0–9, Bindestrich (3–48 Zeichen).')).toBeVisible()
    await expectNoOverflow(page)
    await attach(page, testInfo, 'online-booking-slug-preview-de-375')

    const save = page.getByRole('button', { name: 'Speichern', exact: true })
    await expectTapTarget(save)
    await save.click()
    const dialog = page.getByTestId('online-booking-slug-dialog')
    await expect(dialog).toContainText('Der bisherige Link funktioniert dann nicht mehr.')
    await expectTapTarget(dialog.getByRole('button', { name: 'Kennung ändern' }))
    await attach(page, testInfo, 'online-booking-slug-change-confirm-de-375')

    await dialog.getByRole('button', { name: 'Abbrechen' }).click()
    expect(state.patches).toEqual([])
    await save.click()
    await dialog.getByRole('button', { name: 'Kennung ändern' }).click()
    await expect(page.getByTestId('online-booking-link-value')).toContainText('/book/autohaus-mueller')
    expect(state.patches).toEqual([{ publicSlug: 'autohaus-mueller' }])
    expect(errors).toEqual([])
    await attach(page, testInfo, 'online-booking-slug-changed-de-375')
  })

  for (const width of [375, 1280]) {
    test(`AUT-2606: WHEN "A b" is saved THEN the dialog names /book/a-b and the toast the saved value; WHEN 2 characters THEN the reason shows under the button (${width})`, async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true })
      await mockSettingsBootstrap(page)
      const state = await mockOnlineBooking(page, { enabled: true, types: [type57a] })

      await page.setViewportSize({ width, height: 812 })
      await page.goto('/settings/online-booking')
      const input = page.getByLabel('Kennung')
      const save = page.getByRole('button', { name: 'Speichern', exact: true })
      await expect(page.locator('#online-booking-slug-reason')).toHaveCount(0)

      await input.fill('ab')
      await expect(save).toBeDisabled()
      await expect(page.locator('#online-booking-slug-reason')).toHaveText('Mindestens 3 Zeichen')
      await expectNoOverflow(page)
      await page.locator('#online-booking-slug-reason').scrollIntoViewIfNeeded()
      await attach(page, testInfo, `online-booking-slug-too-short-de-${width}`)

      await input.fill('A b')
      await expect(input).toHaveValue('a-b')
      await save.click()
      const dialog = page.getByTestId('online-booking-slug-dialog')
      await expect(page.getByTestId('online-booking-slug-dialog-preview')).toContainText('/book/a-b')
      await expectNoOverflow(page)
      await attach(page, testInfo, `online-booking-slug-dialog-preview-de-${width}`)
      await dialog.getByRole('button', { name: 'Kennung ändern' }).click()
      const toast = page.getByText('Link gespeichert: a-b')
      await expect(toast).toBeVisible()
      await expect(toast.locator('xpath=ancestor::li[1]')).toHaveCSS('opacity', '1')
      await attach(page, testInfo, `online-booking-slug-saved-toast-de-${width}`)
      expect(state.patches).toEqual([{ publicSlug: 'a-b' }])
    })
  }

  test('AUT-2183: WHEN the slug is already taken THEN a field error shows the specific text', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true, types: [type57a], slugTaken: true })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    await page.getByLabel('Kennung').fill('vergeben')
    await page.getByRole('button', { name: 'Speichern', exact: true }).click()
    await page.getByTestId('online-booking-slug-dialog').getByRole('button', { name: 'Kennung ändern' }).click()
    await expect(page.getByTestId('online-booking-slug-error')).toHaveText('Dieser Buchungslink ist bereits vergeben.')
    await expectNoOverflow(page)
    await attach(page, testInfo, 'online-booking-slug-taken-error-de-375')
  })

  test('AUT-2181: WHEN the lead time is set to 48 h THEN only that value is saved and shown after reload', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true })
    await mockSettingsBootstrap(page)
    const state = await mockOnlineBooking(page, { enabled: true, types: [type57a] })
    const errors = watchBrowserErrors(page)

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    const lead = page.getByLabel('Vorlauf (Std.)')
    await expect(lead).toHaveValue('24')
    await expect(page.getByLabel('Horizont (Tage)')).toHaveValue('42')
    await expectTapTarget(lead)
    await attach(page, testInfo, 'online-booking-rules-default-de-375')

    await lead.fill('48')
    await page.getByRole('button', { name: 'Regeln speichern' }).click()
    await expect(page.getByText('Regeln gespeichert')).toBeVisible()
    expect(state.patches).toEqual([{ minLeadHours: 48 }])
    await expectNoOverflow(page)
    await lead.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'online-booking-rules-saved-de-375')

    await page.reload()
    await expect(page.getByLabel('Vorlauf (Std.)')).toHaveValue('48')
    await page.getByLabel('Vorlauf (Std.)').scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'online-booking-rules-after-reload-de-375')
    expect(errors).toEqual([])
  })

  test('AUT-2181: WHEN a value is out of range THEN saving is blocked', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true })
    await mockSettingsBootstrap(page)
    const state = await mockOnlineBooking(page, { enabled: true, types: [type57a] })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    const hold = page.getByLabel('Reservierung (Std.)')
    await hold.fill('100')
    await expect(hold).toHaveAttribute('aria-invalid', 'true')
    const save = page.getByRole('button', { name: 'Regeln speichern' })
    await expect(save).toBeDisabled()
    expect(state.patches).toEqual([])
    await save.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'online-booking-rules-invalid-de-375')
  })

  for (const width of [375, 1280]) {
    test(`AUT-2630: WHEN the stored rules are valid THEN "Buchbar ab … bis …" shows; WHEN lead exceeds the horizon THEN field error and visible reason (${width})`, async ({ page }, testInfo) => {
      await setFlags(page, { enabled: true })
      await mockSettingsBootstrap(page)
      const state = await mockOnlineBooking(page, { enabled: true, types: [type57a] })

      await page.setViewportSize({ width, height: 812 })
      await page.goto('/settings/online-booking')
      const window = page.getByTestId('online-booking-window')
      await expect(window).toContainText('Buchbar ab')
      await window.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `online-booking-window-valid-de-${width}`)

      await page.getByLabel('Vorlauf (Std.)').fill('720')
      await page.getByLabel('Horizont (Tage)').fill('7')
      await expect(page.getByLabel('Vorlauf (Std.)')).toHaveAttribute('aria-invalid', 'true')
      await expect(page.getByText('Vorlauf liegt jenseits des Horizonts')).toBeVisible()
      await expect(window).toHaveCount(0)
      const reason = page.getByTestId('online-booking-rules').getByTestId('disabled-reason')
      await expect(reason).toHaveText('Vorlauf größer als Horizont')
      await expect(page.getByRole('button', { name: 'Regeln speichern' })).toBeDisabled()
      expect(state.patches).toEqual([])
      await expectNoOverflow(page)
      await reason.scrollIntoViewIfNeeded()
      await attach(page, testInfo, `online-booking-window-empty-de-${width}`)
    })
  }

  test('Scenario 1: WHEN an admin creates a type "§57a" with 60 minutes THEN it is listed', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'ADMIN' })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    await expect(page.getByTestId('online-booking-types')).toBeVisible()
    await expect(page.getByText('Keine Terminarten')).toBeVisible()

    await page.getByRole('button', { name: 'Terminart', exact: true }).click()
    await page.getByLabel('Name').fill('§57a')
    await page.getByLabel('Dauer (Min.)').fill('60')
    await expectTapTarget(page.getByRole('button', { name: 'Speichern' }))
    await page.getByRole('button', { name: 'Speichern' }).click()

    const list = page.getByTestId('online-booking-types')
    await expect(list.getByText('§57a', { exact: true })).toBeVisible()
    await expect(list.getByText('60 Min.')).toBeVisible()
    await expectNoOverflow(page)
    await attach(page, testInfo, 'online-booking-admin-created-type-de-375')
  })

  test('AUT-3453: WHEN an advisor opens online booking THEN the types are listed without any change button', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'SALES' })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true, types: [type57a] })
    const errors = watchBrowserErrors(page)

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    const list = page.getByTestId('online-booking-types')
    await expect(list.getByText('§57a-Begutachtung')).toBeVisible()
    await expect(page.getByTestId('settings-read-only-hint')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'Online-Buchung aktiv' })).toBeDisabled()
    for (const name of ['Terminart', 'Bearbeiten', 'Deaktivieren']) {
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0)
    }
    await expectNoOverflow(page)
    expect(errors).toEqual([])
    await list.scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'online-booking-advisor-read-only-types-de-375')
  })

  test('AUT-2182: WHEN the active site has no link THEN every site is listed and the link can be created', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true, types: [type57a], grazLink: false })
    const errors = watchBrowserErrors(page)

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    const sites = page.getByTestId('online-booking-sites')
    await expect(sites.getByTestId('online-booking-site-e2e-site-id')).toContainText('Nicht eingerichtet')
    await expect(sites.getByTestId('online-booking-site-e2e-site-wien')).toContainText('/book/wien-ab12cd')
    await expectNoOverflow(page)
    await attach(page, testInfo, 'online-booking-site-without-link-de-375')

    const create = sites.getByRole('button', { name: 'Link anlegen' })
    await expectTapTarget(create)
    await create.click()
    await expect(page.getByTestId('online-booking-link-value')).toContainText(`/book/${SLUG}`)
    await expect(page.getByText('Buchungslink: Graz')).toBeVisible()
    expect(errors).toEqual([])
    await attach(page, testInfo, 'online-booking-site-link-created-de-375')
  })

  test('AUT-2182: WHEN online booking is switched off with several sites THEN the affected sites are named', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true, types: [type57a] })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    await page.getByRole('checkbox', { name: 'Online-Buchung aktiv' }).click()
    await expect(page.getByTestId('online-booking-disable-dialog')).toContainText('Graz, Wien')
    await expect(page.getByRole('button', { name: 'Ausschalten', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Ausschalten und absagen' })).toHaveCount(0)
    await expectNoOverflow(page)
    await attach(page, testInfo, 'online-booking-disable-sites-de-375')
  })

  test('AUT-2184: WHEN a type has 45 minutes THEN list and dialog show the 60 minutes customers see', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'ADMIN' })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, {
      enabled: true,
      types: [{ ...type57a, id: 'type-tyre', name: 'Reifenwechsel', defaultDurationMinutes: 45 }],
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    const list = page.getByTestId('online-booking-types')
    await expect(list.getByText('45 Min.', { exact: true })).toBeVisible()
    await expect(list.getByText('Kunden: 60 Min.')).toBeVisible()
    await expectNoOverflow(page)
    await list.getByText('Kunden: 60 Min.').scrollIntoViewIfNeeded()
    await attach(page, testInfo, 'appointment-type-customer-duration-list-de-375')

    await page.getByRole('button', { name: 'Bearbeiten' }).click()
    await expect(page.getByText('Kunden sehen 60 Min. (Raster 30 Min.)')).toBeVisible()
    await attach(page, testInfo, 'appointment-type-customer-duration-dialog-de-375')
  })

  test('AUT-2617: WHEN the duration matches the grid THEN the dialog shows no grid hint', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'ADMIN' })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, {
      enabled: true,
      types: [{ ...type57a, id: 'type-grid', name: 'Ölwechsel', defaultDurationMinutes: 60 }],
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    await page.getByRole('button', { name: 'Bearbeiten' }).click()
    await expect(page.getByLabel('Dauer (Min.)')).toHaveValue('60')
    await expect(page.getByText(/Kunden sehen/)).toHaveCount(0)
    await attach(page, testInfo, 'appointment-type-grid-hint-hidden-de-375')
  })

  test('AUT-2184: WHEN the duration is 0 THEN a field hint names the allowed range', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'ADMIN' })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    await page.getByRole('button', { name: 'Terminart', exact: true }).click()
    await page.getByLabel('Name').fill('Test')
    await page.getByLabel('Dauer (Min.)').fill('0')
    await expect(page.getByText('Erlaubt: 1–600 Min.')).toBeVisible()
    await page.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByText('Erlaubt: 1–600 Min.')).toBeVisible()
    await expect(page.getByLabel('Dauer (Min.)')).toHaveAttribute('aria-invalid', 'true')
    await attach(page, testInfo, 'appointment-type-duration-invalid-de-375')
  })

  test('AUT-2153: WHEN a type requires an alignment rig THEN the choice is saved with the type', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'ADMIN' })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    await page.getByRole('button', { name: 'Terminart', exact: true }).click()
    await page.getByLabel('Name').fill('Achsvermessung')
    await expect(page.getByRole('combobox', { name: 'Benötigter Arbeitsplatz' })).toContainText('Beliebiger Arbeitsplatz')
    await page.getByRole('combobox', { name: 'Benötigter Arbeitsplatz' }).click()
    await page.getByRole('option', { name: 'Achsmessstand' }).click()
    await expect(page.getByRole('combobox', { name: 'Benötigter Arbeitsplatz' })).toContainText('Achsmessstand')
    await attach(page, testInfo, 'appointment-type-required-bay-de-375')

    const request = page.waitForRequest(
      (req) => req.method() === 'POST' && req.url().includes('/api/online-booking/appointment-types'),
    )
    await page.getByRole('button', { name: 'Speichern' }).click()
    expect((await request).postDataJSON()).toMatchObject({ name: 'Achsvermessung', requiredBayKind: 'ALIGNMENT' })
    await expect(page.getByTestId('online-booking-types').getByText('Achsvermessung', { exact: true })).toBeVisible()
  })

  test('Scenario 4: WHEN a mechanic opens online booking settings THEN the page is not offered', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true, role: 'TECH' })
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true, types: [type57a] })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings')
    await expect(page.locator('a[href="/settings/online-booking"]')).toHaveCount(0)
    await page.goto('/settings/online-booking')
    await expect(page.getByTestId('online-booking-types')).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: 'Online-Buchung aktiv' })).toHaveCount(0)
    await expect(page.getByRole('heading', { name: deWorkshop.mechanic.accessDenied.title })).toBeVisible()
    await attach(page, testInfo, 'online-booking-mechanic-denied-de-375')
  })

  test('WHEN the UI is English THEN the tab renders translated copy', async ({ page }, testInfo) => {
    await setFlags(page, { enabled: true })
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await mockSettingsBootstrap(page)
    await mockOnlineBooking(page, { enabled: true, types: [type57a] })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/settings/online-booking')
    await expect(page.getByRole('checkbox', { name: 'Online booking on' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copy link' })).toBeVisible()
    await expect(page.getByText('60 min')).toBeVisible()
    await expectNoOverflow(page)
    await attach(page, testInfo, 'online-booking-on-en-375')
  })
})
