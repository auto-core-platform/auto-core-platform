import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_WORKSHOP } from './helpers/de-workshop'
import { DE_COMMON } from './helpers/de-common'
import { DE_VEHICLES } from './helpers/de-vehicles'
import AxeBuilder from '@axe-core/playwright'
import { createMockListResponse } from './utils/mock-factories'
import { clickPickerlRowAction } from './helpers/pickerl-card-action'

async function chooseResult(page: Page, result = 'Erreicht') {
  await page.getByRole('dialog').getByRole('combobox', { name: 'Ergebnis' }).click()
  await page.getByRole('option', { name: result, exact: true }).click()
}

/**
 * Collects console errors, page errors and failed Pickerl list/export responses (status >= 400) of the search flow
 * (AUT-1804). "Failed to load resource" console lines are covered by the response check, scoped to the Pickerl API,
 * so unmocked shell calls (sites, saved views) do not count.
 */
function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('/api/vehicles/pickerl-due')) errors.push(`http ${response.status()}: ${response.url()}`)
  })
  return errors
}

test.describe('Pickerl due list and dashboard widgets', () => {

  test('open §57a order at another site shows its site and opens after switching the site (AUT-1807, 375 and desktop)', async ({ page }, testInfo) => {
    let switchedTo: unknown
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      if (route.request().url().includes('/export')) return route.continue()
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse([
            {
              id: 'v-pk04',
              make: 'VW',
              model: 'Golf',
              plate: 'W-PK04',
              customer: { first_name: 'A', last_name: 'B', type: 'PRIVATE' },
              pickerl_due: { status: 'UNKNOWN', due_month: null, last_inspected_on: null, rule_id: 'm1-legacy-pre-2027', warnings: [] },
              open_pickerl_order: { id: 'wo-11', order_number: 'WO-2026-0011', site_id: 'site-wien', site_name: 'Wien', is_active_site: false },
            },
          ], 1),
        ),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/me/active-site'), async (route) => {
      switchedTo = route.request().postDataJSON()
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ activeSiteId: 'site-wien' }) })
    })

    const siteLabel = page.getByTestId('pickerl-open-order-site').first()
    // The site switch is the same dialog on both widths; the 375 step proves the label and the 44px target.
    const openButton = page.getByRole('button', { name: '§57a-Auftrag öffnen' }).first()

    await test.step('375: the open order shows its site and a 44px open entry in the card menu', async () => {
      await page.setViewportSize({ width: 375, height: 800 })
      await page.goto('/vehicles/pickerl-due')
      await page.waitForLoadState('networkidle')

      await expect(page.getByText('W-PK04').first()).toBeVisible()
      await expect(page.getByRole('button', { name: '§57a-Auftrag anlegen' })).toHaveCount(0)
      await expect(siteLabel).toHaveText('WO-2026-0011 · Wien')
      await testInfo.attach('pickerl-due-open-order-other-site-de-375', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.getByRole('button', { name: /Aktionen für/ }).first().click()
      const openItem = page.getByRole('menuitem', { name: '§57a-Auftrag öffnen' })
      expect((await openItem.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
      await expect(page.getByRole('menuitem', { name: '§57a-Auftrag anlegen' })).toHaveCount(0)
    })

    await test.step('desktop: switching the site opens the order at the other site', async () => {
      await page.setViewportSize({ width: 1280, height: 800 })
      await page.goto('/vehicles/pickerl-due')
      await page.waitForLoadState('networkidle')

      await expect(page.getByText('W-PK04').first()).toBeVisible()
      await expect(page.getByRole('button', { name: '§57a-Auftrag anlegen' })).toHaveCount(0)
      await expect(siteLabel).toHaveText('WO-2026-0011 · Wien')
      await testInfo.attach('pickerl-due-open-order-other-site-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await openButton.click()
      await expect(page.getByText('Standort wechseln?')).toBeVisible()
      await testInfo.attach('pickerl-due-switch-site-dialog-de-desktop', {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      await page.getByRole('button', { name: 'Wechseln und öffnen' }).click()
      await expect.poll(() => switchedTo).toMatchObject({ siteId: 'site-wien' })
      await expect(page).toHaveURL(/\/workshop\/orders\/wo-11/)
    })
  })

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
  ]) {
    test(`default view uses the 30-day window and links unknown vehicles (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const browserErrors = collectBrowserErrors(page)
      const requests: Array<{ window: string | null; status: string | null; excludeUnknown: string | null }> = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
        const url = new URL(route.request().url())
        if (url.pathname.endsWith('/export')) return route.continue()
        const status = url.searchParams.get('status')
        requests.push({ window: url.searchParams.get('window'), status, excludeUnknown: url.searchParams.get('exclude_unknown') })
        const unknown = status === 'UNKNOWN'
        const item = {
          id: unknown ? 'v-unknown' : 'v-due',
          make: 'VW',
          model: 'Golf',
          plate: unknown ? 'W-UNBEKANNT-1' : 'W-FAELLIG-1',
          customer: { first_name: 'Max', last_name: 'Mustermann', type: 'PRIVATE' },
          pickerl_due: unknown
            ? { status: 'UNKNOWN', due_month: null, warnings: [] }
            : { status: 'OVERDUE', due_month: '2025-01', warnings: [] },
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [item],
            meta: { total: unknown ? 17 : 1, page: 1, pageSize: 25, pageCount: 1 },
          }),
        })
      })

      await page.goto('/vehicles/pickerl-due')
      await expect(page.getByText('W-FAELLIG-1')).toBeVisible()
      expect(requests.some((request) => request.window === '30' && request.status === null && request.excludeUnknown === 'true')).toBe(true)
      const hint = page.getByTestId('pickerl-unknown-hint')
      await expect(hint).toContainText(`17 ${DE_VEHICLES.pickerlDue.unknownHint}`)
      await testInfo.attach(`pickerl-due-default-30-days-hint-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })

      await hint.getByRole('button').click()
      await expect(page.getByText('W-UNBEKANNT-1')).toBeVisible()
      expect(requests.at(-1)).toEqual({ window: null, status: 'UNKNOWN', excludeUnknown: null })
      await testInfo.attach(`pickerl-due-unknown-status-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
      expect(browserErrors).toEqual([])
    })
  }

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
  ]) {
    test(`search is sent to the API and finds a row beyond page 1 (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      const browserErrors = collectBrowserErrors(page)
      const searches: Array<string | null> = []
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
        const url = new URL(route.request().url())
        if (url.pathname.endsWith('/export')) return route.continue()
        const search = url.searchParams.get('search')
        searches.push(search)
        if (search === 'ZZZ-NOPE') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([])) })
        }
        const hit = search?.toLowerCase().replace(/[\s-]/g, '') === 'wpk20'
        const item = {
          id: hit ? 'v-pk20' : 'v-new',
          make: 'VW',
          model: 'Golf',
          plate: hit ? 'W-PK20' : 'W-NEU-1',
          customer: { first_name: 'Max', last_name: 'Mustermann', type: 'PRIVATE' },
          pickerl_due: { status: 'OVERDUE', due_month: '2025-01', warnings: [] },
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [item],
            meta: { total: hit ? 1 : 52, page: 1, pageSize: 25, pageCount: hit ? 1 : 3 },
          }),
        })
      })

      await test.step('search for w pk 20 finds the row beyond page 1', async () => {
        await page.goto('/vehicles/pickerl-due')
        await page.waitForLoadState('networkidle')
        await page.getByPlaceholder(DE_VEHICLES.pickerlDue.searchPlaceholder).fill('w pk 20')
        await expect(page.getByText('W-PK20').first()).toBeVisible()
        await expect(page.getByText(DE_COMMON.dataTable.noResults)).toHaveCount(0)
        expect(searches).toContain('w pk 20')
        expect(browserErrors).toEqual([])
        await testInfo.attach(`pickerl-due-search-page3-hit-de-${viewport.name}`, {
          body: await page.screenshot(),
          contentType: 'image/png',
        })
      })

      await test.step('search without a match shows the empty state', async () => {
        await page.goto('/vehicles/pickerl-due?search=ZZZ-NOPE')
        await page.waitForLoadState('networkidle')
        await expect(page.getByText(DE_COMMON.dataTable.noMatches.replace('{{term}}', 'ZZZ-NOPE')).first()).toBeVisible()
        expect(browserErrors).toEqual([])
        await testInfo.attach('pickerl-due-search-empty-de', { body: await page.screenshot(), contentType: 'image/png' })
      })
    })
  }

  for (const viewport of [{ name: '375', width: 375, height: 800 }, { name: 'desktop', width: 1280, height: 800 }]) {
    test(`AUT-2361: Unbekannt shows the reason and a link to the vehicle (${viewport.name})`, async ({ page }, testInfo) => {
      const browserErrors = collectBrowserErrors(page)
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
        if (route.request().url().includes('/export')) return route.continue()
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            createMockListResponse([
              {
                id: 'v-pknone',
                make: 'Skoda',
                model: 'Octavia',
                plate: 'W-PKNONE',
                customer: { first_name: 'A', last_name: 'B', type: 'PRIVATE' },
                pickerl_due: {
                  status: 'UNKNOWN',
                  due_month: null,
                  last_inspected_on: null,
                  rule_id: 'm1-legacy-pre-2027',
                  warnings: [{ code: 'FIRST_REGISTRATION_MISSING', message: 'First registration missing' }],
                },
              },
            ], 1),
          ),
        })
      })
      await page.goto('/vehicles/pickerl-due?status=UNKNOWN')
      await page.waitForLoadState('networkidle')
      const reason = page.getByTestId('pickerl-unknown-reason').first()
      await expect(reason).toContainText(DE_VEHICLES.pickerlSection.missingFirstRegistration)
      const link = reason.getByRole('link', { name: DE_VEHICLES.recordPickerlDialog.firstRegistrationLink })
      await expect(link).toHaveAttribute('href', '/vehicles/v-pknone')
      expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      // Centre the card so the fixed bottom nav on phones does not cover it; the trial click fails if anything still does.
      await reason.evaluate((el) => el.scrollIntoView({ block: 'center' }))
      await expect(reason).toBeVisible()
      await link.click({ trial: true })
      const reasonBox = (await reason.boundingBox())!
      expect(reasonBox.x).toBeGreaterThanOrEqual(0)
      expect(reasonBox.x + reasonBox.width).toBeLessThanOrEqual(viewport.width)
      expect(browserErrors).toEqual([])
      await testInfo.attach(`pickerl-due-unknown-reason-de-${viewport.name}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }

  test('opens the existing intake and posts a §57a task for a due vehicle without km and fuel', async ({ page }, testInfo) => {
    const browserErrors = collectBrowserErrors(page)
    let postedPayload: Record<string, unknown> | undefined
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([
          {
            id: 'vehicle-57a',
            make: 'VW',
            model: 'Golf',
            plate: 'W-57A-1',
            customer: { id: 'customer-57a', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
            pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
          },
        ], 1)),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-57a'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'vehicle-57a', make: 'VW', model: 'Golf', year: 2020,
          plate: 'W-57A-1', vin: 'VIN-57A-1234567890',
          customer: { id: 'customer-57a', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
        }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      postedPayload = route.request().postDataJSON() as Record<string, unknown>
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'order-57a' }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/order-57a'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'order-57a', tasks: [], vehicle: { id: 'vehicle-57a' } }) })
    })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: '§57a-Auftrag anlegen' }).first().click()
    await expect(page.getByRole('heading', { name: DE_WORKSHOP.orderIntake.title })).toBeVisible()
    // AUT-1815: nobody knows km or fuel on the phone, so the §57a dialog does not ask for them.
    await expect(page.locator('#order-intake-odometer')).toHaveCount(0)
    await expect(page.locator('#order-intake-fuel')).toHaveCount(0)
    await testInfo.attach('pickerl-create-dialog-no-km-fuel-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: '§57a-Auftrag anlegen' }).last().click()

    await expect.poll(() => postedPayload).toMatchObject({
      vehicleId: 'vehicle-57a',
      customerId: 'customer-57a',
      createPickerlTask: true,
    })
    expect(postedPayload).not.toHaveProperty('odometer')
    expect(postedPayload).not.toHaveProperty('fuelLevel')
    expect(browserErrors).toEqual([])
  })

  test('asks for confirmation before a second §57a order is created while one is open at another site (AUT-1807)', async ({ page }, testInfo) => {
    const posted: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([
          {
            id: 'vehicle-57a',
            make: 'VW',
            model: 'Golf',
            plate: 'W-57A-1',
            customer: { id: 'customer-57a', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
            pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
          },
        ], 1)),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-57a'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'vehicle-57a', make: 'VW', model: 'Golf', year: 2020,
          plate: 'W-57A-1', vin: 'VIN-57A-1234567890',
          customer: { id: 'customer-57a', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
        }),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const payload = route.request().postDataJSON() as Record<string, unknown>
      posted.push(payload)
      if (!payload.confirmPickerlOtherSite) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            statusCode: 409,
            code: 'PICKERL_ORDER_AT_OTHER_SITE',
            message: 'A §57a order for this vehicle is already open at another site.',
            orderId: 'wo-11',
            orderNumber: 'WO-2026-0011',
            siteName: 'Wien',
          }),
        })
      }
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: 'order-57a' }) })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/order-57a'), async (route) => {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'order-57a', tasks: [], vehicle: { id: 'vehicle-57a' } }) })
    })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: '§57a-Auftrag anlegen' }).first().click()
    await expect(page.getByRole('heading', { name: DE_WORKSHOP.orderIntake.title })).toBeVisible()
    await page.getByRole('button', { name: '§57a-Auftrag anlegen' }).last().click()

    const confirm = page.getByTestId('pickerl-other-site-confirm')
    await expect(confirm).toContainText('WO-2026-0011 · Wien')
    expect(posted).toHaveLength(1)
    expect(posted[0]).not.toHaveProperty('confirmPickerlOtherSite')
    await testInfo.attach('pickerl-due-second-order-confirm-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await confirm.getByRole('button', { name: 'Trotzdem anlegen' }).click()
    await expect.poll(() => posted.length).toBe(2)
    expect(posted[1]).toMatchObject({ vehicleId: 'vehicle-57a', createPickerlTask: true, confirmPickerlOtherSite: true })
  })

  test('shows last contact outcome badge and filters Nicht erreicht (AUT-1812)', async ({ page }, testInfo) => {
    const requestedContacted: Array<string | null> = []
    const base = {
      last_contacted_at: '2026-11-20T10:00:00.000Z',
      last_contact_channel: 'PHONE',
      last_contact_by: 'Max Berater',
      phone_consent_allowed: true,
      pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
    }
    const allRows = [
      { ...base, id: 'v-na', make: 'Audi', model: 'A4', plate: 'W-NA-1', customer: { first_name: 'Anna', last_name: 'Keine', type: 'PRIVATE' }, last_contact_outcome: 'NO_ANSWER' },
      { ...base, id: 'v-dc', make: 'VW', model: 'Golf', plate: 'W-DC-1', customer: { first_name: 'Dora', last_name: 'Nein', type: 'PRIVATE' }, last_contact_outcome: 'DECLINED' },
      { ...base, id: 'v-ab', make: 'Seat', model: 'Leon', plate: 'W-AB-1', customer: { first_name: 'Karl', last_name: 'Termin', type: 'PRIVATE' }, last_contact_outcome: 'APPOINTMENT_BOOKED' },
    ]
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      if (route.request().url().includes('/export')) return route.continue()
      const contacted = new URL(route.request().url()).searchParams.get('contacted')
      requestedContacted.push(contacted)
      const rows = allRows.filter((r) => {
        if (contacted === 'no_answer') return r.last_contact_outcome === 'NO_ANSWER'
        if (contacted === 'declined') return r.last_contact_outcome === 'DECLINED'
        return true
      })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(rows, rows.length)),
      })
    })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')

    await expect(page.locator('tr', { hasText: 'W-NA-1' }).getByText('Nicht erreicht')).toBeVisible()
    await expect(page.locator('tr', { hasText: 'W-DC-1' }).getByText('Kein Interesse')).toBeVisible()
    await expect(page.locator('tr', { hasText: 'W-AB-1' }).getByText('Termin vereinbart')).toBeVisible()
    await testInfo.attach('pickerl-due-outcome-badge-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('combobox', { name: 'Kontaktstatus' }).click()
    await page.getByRole('option', { name: 'Nicht erreicht' }).click()
    await expect(page.getByText('W-NA-1')).toBeVisible()
    await expect(page.getByText('W-DC-1')).toHaveCount(0)
    expect(requestedContacted).toContain('no_answer')
    await testInfo.attach('pickerl-due-filter-no-answer-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('shows contact column, phone consent gate, dialog reason/warning, revoke, filter, and 375px mobile layout', async ({ page }, testInfo) => {
    let phoneConsent = true
    let lastContact: Record<string, unknown> = {
      last_contacted_at: '2026-11-20T10:00:00.000Z',
      last_contact_channel: 'PHONE',
      last_contact_by: 'Max Berater',
    }

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      const url = new URL(route.request().url())
      const contactedParam = url.searchParams.get('contacted')
      const rows = [
        {
          id: 'v-consented',
          make: 'Audi',
          model: 'A4',
          plate: 'W-CALL-1',
          customer: { first_name: 'Anna', last_name: 'Telefon', phone: '+43660111222', type: 'PRIVATE' },
          pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
          ...lastContact,
          phone_consent_allowed: phoneConsent,
        },
        {
          id: 'v-email-only',
          make: 'VW',
          model: 'Golf',
          plate: 'W-EMAIL-1',
          customer: { first_name: 'Bernd', last_name: 'NurEmail', phone: '+43660333444', type: 'PRIVATE' },
          pickerl_due: { status: 'DUE_SOON', due_month: '2026-12', warnings: [] },
          last_contacted_at: null,
          last_contact_channel: null,
          last_contact_by: null,
          phone_consent_allowed: false,
        },
      ].filter((r) => {
        if (contactedParam === 'no') return !r.last_contacted_at
        if (contactedParam === 'yes') return Boolean(r.last_contacted_at)
        return true
      })

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(rows, rows.length)),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v-email-only/pickerl-contacts'), async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [], open_follow_up_on: null } })
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'log-1', phone_consent_allowed: false }),
      })
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v-consented/pickerl-contacts'), async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [], open_follow_up_on: null } })
      const body = route.request().postDataJSON() as { revoke_phone_consent?: boolean }
      if (body.revoke_phone_consent) {
        phoneConsent = false
      }
      lastContact = {
        last_contacted_at: new Date().toISOString(),
        last_contact_channel: 'PHONE',
        last_contact_by: 'Max Berater',
      }
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'log-2', phone_consent_allowed: phoneConsent }),
      })
    })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')

    await expect(page.getByText(/Telefon · Max Berater/).first()).toBeVisible()
    await expect(page.getByRole('link', { name: '+43660111222' })).toBeVisible()
    await expect(page.getByTestId('pickerl-no-consent-badge').first()).toBeVisible()
    await testInfo.attach('pickerl-due-contact-and-consent-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Scenario 1: record a phone contact (without revoking) and verify today's date, "Telefon", and actor name
    const consentedRow = page.locator('tr', { hasText: 'W-CALL-1' })
    await consentedRow.getByRole('button', { name: 'Kontakt erfassen' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await chooseResult(page)
    await page.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(
      consentedRow.getByText(/^\d{2}\.\d{2}\.\d{4} · Telefon · Max Berater$/),
    ).toBeVisible()
    await expect(consentedRow.getByText(/20\.11\.2026/)).toHaveCount(0)
    await testInfo.attach('pickerl-due-contact-recorded-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Scenario 6a: open dialog on row without consent, choose MARKETING_CALL_WITHOUT_CONSENT
    const emailRow = page.locator('tr', { hasText: 'W-EMAIL-1' })
    await emailRow.getByRole('button', { name: 'Kontakt erfassen' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.getByLabel('Grund (ohne Telefon-Einwilligung)').click()
    await page.getByRole('option', { name: 'Werbeanruf ohne Einwilligung' }).click()
    await expect(page.getByRole('alert')).toContainText('Audit-Log')
    await testInfo.attach('pickerl-due-contact-dialog-no-consent-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Abbrechen' }).click()

    // Scenario 6b: revoke consent on consented row
    await consentedRow.getByRole('button', { name: 'Kontakt erfassen' }).click()
    await page.getByLabel('Kunde widerruft Einwilligung').click()
    await chooseResult(page)
    await page.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()
    await expect(
      consentedRow.getByTestId('pickerl-no-consent-badge'),
    ).toBeVisible()
    await expect(consentedRow.getByRole('link', { name: '+43660111222' })).toHaveCount(0)
    await testInfo.attach('pickerl-due-consent-revoked-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Scenario 3: filter "Kontaktiert: Nein"
    await page.getByLabel('Kontaktstatus').click()
    await page.getByRole('option', { name: 'Kontaktiert: Nein' }).click()
    await expect(page).toHaveURL(/filter_contacted=no/)
    await expect(page.getByText('W-EMAIL-1').first()).toBeVisible()
    await expect(page.getByText('W-CALL-1')).toHaveCount(0)
    await testInfo.attach('pickerl-due-filter-uncontacted-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // Mobile 375px: secondary line + card button >=44px + ⋯ sheet action with >=44px tap target
    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await expect(page.getByText(/Telefon · Max Berater/).first()).toBeVisible()
    const cardContactBtn = page.getByRole('button', { name: 'Kontakt erfassen' }).first()
    await expect(cardContactBtn).toBeVisible()
    const cardBtnBox = await cardContactBtn.boundingBox()
    expect(cardBtnBox?.height ?? 0).toBeGreaterThanOrEqual(44)
    const moreBtn = page.getByRole('button', { name: /Aktionen für/i }).first()
    await moreBtn.click()
    const contactMenuItem = page.getByRole('menuitem', { name: 'Kontakt erfassen' })
    await expect(contactMenuItem).toBeVisible()
    const box = await contactMenuItem.boundingBox()
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('pickerl-due-mobile-375-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('saves and reopens contacted=no view (Scenario 5)', async ({ page }, testInfo) => {
    const savedViews: Array<Record<string, unknown>> = []
    const scenario5Windows: Array<string | null> = []

    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: savedViews }),
        })
        return
      }
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON() as { name: string; href: string; listPath: string }
        const created = {
          id: 'sv-pickerl-1',
          listPath: body.listPath,
          name: body.name,
          href: body.href,
          visibility: 'PERSONAL',
          ownerUserId: 'test-user',
          version: 1,
          createdAt: '2026-11-25T08:00:00.000Z',
          updatedAt: '2026-11-25T08:00:00.000Z',
        }
        savedViews.push(created)
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        })
        return
      }
      await route.continue()
    })

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      const url = new URL(route.request().url())
      const contactedParam = url.searchParams.get('contacted')
      if (contactedParam === 'no') {
        scenario5Windows.push(url.searchParams.get('window'))
      }
      const rows = [
        {
          id: 'v-consented',
          make: 'Audi',
          model: 'A4',
          plate: 'W-CALL-1',
          customer: { first_name: 'Anna', last_name: 'Telefon', phone: '+43660111222', type: 'PRIVATE' },
          pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
          last_contacted_at: '2026-11-20T10:00:00.000Z',
          last_contact_channel: 'PHONE',
          last_contact_by: 'Max Berater',
          phone_consent_allowed: true,
        },
        {
          id: 'v-email-only',
          make: 'VW',
          model: 'Golf',
          plate: 'W-EMAIL-1',
          customer: { first_name: 'Bernd', last_name: 'NurEmail', phone: '+43660333444', type: 'PRIVATE' },
          pickerl_due: { status: 'DUE_SOON', due_month: '2026-12', warnings: [] },
          last_contacted_at: null,
          last_contact_channel: null,
          last_contact_by: null,
          phone_consent_allowed: false,
        },
      ].filter((r) => {
        if (contactedParam === 'no') return !r.last_contacted_at
        if (contactedParam === 'yes') return Boolean(r.last_contacted_at)
        return true
      })

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(rows, rows.length)),
      })
    })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')

    await page.getByLabel('Kontaktstatus').click()
    await page.getByRole('option', { name: 'Kontaktiert: Nein' }).click()
    await expect(page).toHaveURL(/filter_contacted=no/)

    await page
      .getByRole('button', {
        name: DE_COMMON.savedViews.saveAria.replace('{{title}}', DE_VEHICLES.pickerlDue.title),
      })
      .click()
    const saveDialog = page.getByRole('dialog', { name: DE_COMMON.savedViews.title })
    await saveDialog.getByLabel(DE_COMMON.savedViews.nameLabel, { exact: true }).fill('Nicht kontaktiert')
    await saveDialog.getByRole('button', { name: DE_COMMON.actions.save, exact: true }).click()
    await expect(saveDialog).toBeHidden()

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await expect(page.getByText('W-CALL-1').first()).toBeVisible()

    await page
      .getByRole('button', {
        name: DE_COMMON.savedViews.menuAria.replace('{{title}}', DE_VEHICLES.pickerlDue.title),
      })
      .click()
    await page
      .getByRole('dialog', { name: DE_COMMON.savedViews.menuTitle })
      .getByRole('button', { name: 'Nicht kontaktiert', exact: true })
      .click()

    await expect(page).toHaveURL(/filter_contacted=no/)
    await expect(page.getByText('W-EMAIL-1').first()).toBeVisible()
    await expect(page.getByText('W-CALL-1')).toHaveCount(0)
    // The saved view was made on the 30-day default, so it carries filter_window=30 and keeps it on reopening.
    await expect(page).toHaveURL(/filter_window=30/)
    expect(scenario5Windows.at(-1)).toBe('30')
    await testInfo.attach('pickerl-due-saved-view-reopened-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Pickerl contact dialog: grant phone consent (AUT-1814)', () => {
  type GrantBody = {
    grant_phone_consent?: boolean
    phone_consent_text_version?: string
    phone_consent_text_snapshot?: string
    no_consent_reason?: string
  }

  async function mockList(page: Page, consentFor: () => boolean) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      const rows = [
        {
          id: 'v-grant',
          make: 'Audi',
          model: 'A4',
          plate: 'W-GRANT-1',
          customer: { first_name: 'Gerda', last_name: 'Zustimmung', phone: '+43660555666', type: 'PRIVATE' },
          pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
          last_contacted_at: null,
          last_contact_channel: null,
          last_contact_by: null,
          phone_consent_allowed: consentFor(),
        },
      ]
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(rows, rows.length)),
      })
    })
  }

  test('granting consent makes the number a tel: link without a reason', async ({ page }, testInfo) => {
    let consent = false
    let posted: GrantBody | null = null
    await mockList(page, () => consent)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v-grant/pickerl-contacts'), async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [], open_follow_up_on: null } })
      posted = route.request().postDataJSON() as GrantBody
      consent = Boolean(posted.grant_phone_consent)
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'log-grant', phone_consent_allowed: consent }),
      })
    })

    await page.goto('/vehicles/pickerl-due')
    const row = page.locator('tr', { hasText: 'W-GRANT-1' })
    await expect(row.getByTestId('pickerl-no-consent-badge')).toBeVisible()
    await expect(row.getByRole('link', { name: '+43660555666' })).toHaveCount(0)
    await row.getByRole('button', { name: 'Kontakt erfassen' }).click()
    await expect(page.getByRole('dialog')).toBeVisible()

    // Result and reason are missing: "Speichern" names both and focuses the first one.
    await page.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByText('Bitte Ergebnis wählen.')).toBeVisible()
    await expect(page.getByText('Bitte Grund auswählen.')).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('combobox', { name: 'Ergebnis' })).toBeFocused()
    expect(posted).toBeNull()
    await testInfo.attach('pickerl-contact-missing-fields-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    // Granting replaces the reason requirement.
    await page.getByLabel('Kunde willigt in Telefon-Erinnerungen ein (Pickerl/Service)').click()
    await expect(page.getByLabel('Grund (ohne Telefon-Einwilligung)')).toHaveCount(0)
    await chooseResult(page)
    await testInfo.attach('pickerl-contact-grant-consent-dialog-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
    await page.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    expect(posted).toMatchObject({
      grant_phone_consent: true,
      phone_consent_text_version: 'pickerl-phone-v1',
    })
    expect(posted!.phone_consent_text_snapshot).toContain('telefonisch')
    expect(posted!.no_consent_reason).toBeUndefined()
    await expect(row.getByRole('link', { name: '+43660555666' })).toBeVisible()
    await expect(row.getByTestId('pickerl-no-consent-badge')).toHaveCount(0)
    await testInfo.attach('pickerl-contact-grant-consent-row-linked-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // The checkbox is only offered without an active consent.
    await row.getByRole('button', { name: 'Kontakt erfassen' }).click()
    await expect(page.getByLabel('Kunde widerruft Einwilligung')).toBeVisible()
    await expect(page.getByLabel('Kunde willigt in Telefon-Erinnerungen ein (Pickerl/Service)')).toHaveCount(0)
    await testInfo.attach('pickerl-contact-grant-consent-hidden-with-consent-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('a restricted customer shows the error and the row stays unchanged (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockList(page, () => false)
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/v-grant/pickerl-contacts'), async (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { data: [], open_follow_up_on: null } })
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({
          statusCode: 400,
          code: 'PICKERL_CONSENT_BLOCKED',
          message: 'Phone consent cannot be recorded: processing is restricted or the customer objected.',
        }),
      })
    })

    await page.goto('/vehicles/pickerl-due')
    await page.getByRole('button', { name: 'Kontakt erfassen' }).first().click()
    const checkbox = page.getByLabel('Kunde willigt in Telefon-Erinnerungen ein (Pickerl/Service)')
    await checkbox.click()
    await chooseResult(page)
    await page.getByRole('button', { name: 'Speichern' }).click()
    await expect(page.getByText('Verarbeitung eingeschränkt oder Kunde hat widersprochen.')).toBeVisible()
    await expect(page.locator('[data-sonner-toast][data-mounted="true"][data-visible="true"]')).toBeVisible()
    await expect(page.getByRole('dialog')).toBeVisible()
    await testInfo.attach('pickerl-contact-grant-consent-blocked-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Neue Plakette eintragen: suggested next plaque (AUT-1803)', () => {
  function localToday() {
    const now = new Date()
    const month = String(now.getMonth() + 1).padStart(2, '0')
    const day = String(now.getDate()).padStart(2, '0')
    return `${now.getFullYear()}-${month}-${day}`
  }

  async function openRecordDialog(
    page: import('@playwright/test').Page,
    nextSuggestion: Record<string, unknown> | null,
    detailStatus = 200,
  ) {
    const plate = 'W-PK-SUGGEST'
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse([
          {
            id: 'vehicle-suggest',
            make: 'VW',
            model: 'Golf',
            plate,
            customer: { id: 'customer-suggest', first_name: 'Alex', last_name: 'Test', type: 'PRIVATE', address_street: 'Hauptstraße 1', address_zip: '1010', address_city: 'Wien', address_country: 'AT' },
            pickerl_due: { status: 'DUE_SOON', due_month: '2026-08', warnings: [] },
          },
        ], 1)),
      })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/vehicle-suggest'), async (route) => {
      if (detailStatus !== 200) {
        return route.fulfill({ status: detailStatus, contentType: 'application/json', body: '{}' })
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'vehicle-suggest', make: 'VW', model: 'Golf', plate,
          pickerl_due: {
            status: 'DUE_SOON', due_month: '2026-08', rule_id: 'm1-legacy-pre-2027', warnings: [],
            last_inspected_on: null, next_suggestion: nextSuggestion,
          },
        }),
      })
    })
    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await expect(page.getByText(plate).first()).toBeVisible()
    await clickPickerlRowAction(page, 'Neue Plakette eintragen')
    await expect(page.getByRole('dialog')).toBeVisible()
    await expect(page.getByRole('dialog').getByRole('heading', { name: `Neue Plakette eintragen · ${plate}` })).toBeVisible()
  }

  test('prefill and reason stay usable at 375px', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await openRecordDialog(page, {
      inspected_on: localToday(),
      year: 2027,
      month: 8,
      reason: 'TOLERANCE_MONTH_KEPT',
      interval_years: 1,
      annual_from_age_years: null,
    })
    await expect(page.getByTestId('pickerl-suggestion-reason')).toBeVisible()
    const save = await page.getByRole('button', { name: 'Speichern' }).boundingBox()
    expect(save?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('pickerl-record-suggestion-mobile-375-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('dialog title names the action and the plate (AUT-1818)', async ({ page }, testInfo) => {
    await openRecordDialog(page, null)
    await testInfo.attach('pickerl-record-dialog-title-plate-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('failed vehicle load shows no reason and the values stay editable', async ({ page }, testInfo) => {
    await openRecordDialog(page, null, 500)
    await expect(page.getByTestId('pickerl-suggestion-reason')).toHaveCount(0)
    await expect(page.getByLabel('Plakette Fälligkeit Jahr')).toBeEnabled()
    await testInfo.attach('pickerl-record-suggestion-load-failed-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

/** AUT-1810: hide a vehicle from the Pickerl due list with a reason, list it under "Ausgeblendet", show it again. */
test.describe('Pickerl due list: hide vehicles (AUT-1810)', () => {
  type HideRow = { id: string; plate: string; hidden: boolean }

  async function mockHideApi(page: Page, options: { hideStatus?: number } = {}) {
    const rows: HideRow[] = [
      { id: 'v-pk01', plate: 'W-PK01', hidden: false },
      { id: 'v-pk30', plate: 'W-PK30', hidden: false },
    ]
    const hideBodies: Array<{ reason?: string; note?: string }> = []
    const unhidden: string[] = []

    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      const url = new URL(route.request().url())
      if (url.pathname.endsWith('/export')) return route.continue()
      const onlyHidden = url.searchParams.get('hidden') === 'only'
      const data = rows
        .filter((row) => row.hidden === onlyHidden)
        .map((row) => ({
          id: row.id,
          make: 'VW',
          model: 'Golf',
          plate: row.plate,
          customer: { first_name: 'Max', last_name: 'Mustermann', type: 'PRIVATE' },
          pickerl_due: { status: 'OVERDUE', due_month: '2019-03', warnings: [] },
          pickerl_hidden: row.hidden
            ? { reason: 'DEREGISTERED', note: 'abgemeldet', hidden_at: '2026-12-09T10:00:00.000Z', hidden_by: 'Max Berater' }
            : null,
        }))
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockListResponse(data, data.length)),
      })
    })

    for (const row of rows) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${row.id}/pickerl-hide`), async (route) => {
        if (route.request().method() === 'POST') {
          if (options.hideStatus && options.hideStatus >= 400) {
            return route.fulfill({ status: options.hideStatus, contentType: 'application/json', body: JSON.stringify({ message: 'boom' }) })
          }
          hideBodies.push(route.request().postDataJSON() as { reason?: string; note?: string })
          row.hidden = true
          return route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({ reason: 'DEREGISTERED', note: 'abgemeldet', hidden_at: '2026-12-09T10:00:00.000Z', hidden_by: 'Max Berater' }),
          })
        }
        unhidden.push(row.id)
        row.hidden = false
        return route.fulfill({ status: 204 })
      })
    }
    return { hideBodies, unhidden }
  }

  test('hides a vehicle with a required reason, lists it under Ausgeblendet and shows it again', async ({ page }, testInfo) => {
    const { hideBodies, unhidden } = await mockHideApi(page)
    const browserErrors = collectBrowserErrors(page)

    await page.goto('/dashboard')
    await page.waitForLoadState('networkidle')
    const dashboardTile = page.getByRole('link', { name: /Pickerl.*30 Tagen/ })
    await expect(dashboardTile).toHaveText(/Tage\s*2$/)

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    const pk01 = page.locator('tr', { hasText: 'W-PK01' })
    await expect(pk01).toBeVisible()

    await pk01.getByRole('button', { name: 'Nicht mehr erinnern' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Ausblenden', exact: true })).toBeDisabled()
    await testInfo.attach('pickerl-hide-dialog-reason-required-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await dialog.getByRole('combobox', { name: 'Grund' }).click()
    await page.getByRole('option', { name: 'Abgemeldet' }).click()
    await dialog.getByLabel('Notiz (optional)').fill('abgemeldet')
    await dialog.getByRole('button', { name: 'Ausblenden', exact: true }).click()

    await expect(dialog).toBeHidden()
    await expect(page.getByText('Fahrzeug ausgeblendet.')).toBeVisible()
    await expect(page.getByText('W-PK01')).toHaveCount(0)
    await expect(page.getByText('W-PK30').first()).toBeVisible()
    expect(hideBodies).toEqual([{ reason: 'DEREGISTERED', note: 'abgemeldet' }])
    await testInfo.attach('pickerl-hidden-removed-from-list-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.goto('/dashboard')
    await page.waitForLoadState('networkidle')
    await expect(dashboardTile).toHaveText(/Tage\s*1$/)
    await testInfo.attach('pickerl-dashboard-count-after-hide-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await page.getByRole('combobox', { name: 'Ansicht' }).click()
    await page.getByRole('option', { name: 'Ausgeblendet' }).click()
    await expect(page).toHaveURL(/filter_hidden=only/)
    const hiddenRow = page.locator('tr', { hasText: 'W-PK01' })
    await expect(hiddenRow).toBeVisible()
    await expect(hiddenRow.getByText('Abgemeldet', { exact: true })).toBeVisible()
    await expect(hiddenRow.getByText(/Max Berater/)).toBeVisible()
    await expect(hiddenRow.getByText(/09\.12\.2026/)).toBeVisible()
    await expect(page.getByText('W-PK30')).toHaveCount(0)
    await testInfo.attach('pickerl-hidden-view-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await hiddenRow.getByRole('button', { name: 'Wieder einblenden' }).click()
    await expect(page.getByText('Fahrzeug wieder eingeblendet.')).toBeVisible()
    await expect(page.getByText(DE_COMMON.dataTable.noResults).first()).toBeVisible()
    expect(unhidden).toEqual(['v-pk01'])
    await testInfo.attach('pickerl-hidden-view-empty-after-unhide-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('combobox', { name: 'Ansicht' }).click()
    await page.getByRole('option', { name: 'Aktiv' }).click()
    await expect(page.getByText('W-PK01').first()).toBeVisible()
    await expect(page.getByText('W-PK30').first()).toBeVisible()
    expect(browserErrors).toEqual([])
    await testInfo.attach('pickerl-unhidden-back-in-list-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('a failed hide keeps the dialog open and the row in the list', async ({ page }, testInfo) => {
    await mockHideApi(page, { hideStatus: 500 })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await page.locator('tr', { hasText: 'W-PK01' }).getByRole('button', { name: 'Nicht mehr erinnern' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: 'Grund' }).click()
    await page.getByRole('option', { name: 'Kunde lehnt ab' }).click()
    await dialog.getByRole('button', { name: 'Ausblenden', exact: true }).click()

    await expect(page.getByText('Das Fahrzeug konnte nicht ausgeblendet werden. Bitte versuchen Sie es erneut.')).toBeVisible()
    await expect(dialog).toBeVisible()
    await expect(page.getByText('W-PK01').first()).toBeVisible()
    await testInfo.attach('pickerl-hide-error-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('hide action and dialog stay usable at 375px with 44px targets', async ({ page }, testInfo) => {
    await mockHideApi(page)
    await page.setViewportSize({ width: 375, height: 812 })

    await page.goto('/vehicles/pickerl-due')
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: /Aktionen für/ }).first().click()
    const hideButton = page.getByRole('menuitem', { name: 'Nicht mehr erinnern' })
    await expect(hideButton).toBeVisible()
    expect((await hideButton.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await hideButton.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const submit = dialog.getByRole('button', { name: 'Ausblenden', exact: true })
    expect((await submit.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    expect((await dialog.getByRole('combobox', { name: 'Grund' }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
    await testInfo.attach('pickerl-hide-dialog-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})

test.describe('Pickerl grace period (AUT-1809)', () => {
  const graceRows = [
    { id: 'v-grace', plate: 'W-PK05', status: 'IN_GRACE', due_month: '2026-08', last_inspected_on: '2018-03-05', latest_valid_until: '2026-12-31', days_remaining: 25 },
    { id: 'v-soon', plate: 'G-482UA', status: 'DUE_SOON', due_month: '2027-01', latest_valid_until: '2027-05-31', days_remaining: 176 },
    { id: 'v-expired', plate: 'W-PK04', status: 'OVERDUE', due_month: '2026-07', latest_valid_until: '2026-11-30', days_remaining: null },
  ]

  async function mockGraceList(page: Page, requestedStatuses: Array<string | null> = []) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      if (route.request().url().includes('/export')) return route.continue()
      const status = new URL(route.request().url()).searchParams.get('status')
      requestedStatuses.push(status)
      const rows = graceRows.filter((row) => !status || row.status === status)
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          createMockListResponse(
            rows.map((row) => ({
              id: row.id,
              make: 'VW',
              model: 'Golf',
              plate: row.plate,
              customer: { first_name: 'Max', last_name: 'Mustermann', type: 'PRIVATE' },
              pickerl_due: {
                status: row.status,
                due_month: row.due_month,
                last_inspected_on: row.last_inspected_on,
                latest_valid_until: row.latest_valid_until,
                days_remaining: row.days_remaining,
                warnings: [],
              },
            })),
            rows.length,
          ),
        ),
      })
    })
  }

  test('dates show as TT.MM.JJJJ and due month as MM/JJJJ (AUT-1816, desktop and 375)', async ({ page }, testInfo) => {
    await mockGraceList(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/vehicles/pickerl-due?filter_window=30')
    await page.waitForLoadState('networkidle')
    const row = page.locator('tr', { hasText: 'W-PK05' })
    await expect(row).toContainText('08/2026')
    await expect(row).toContainText('05.03.2018')
    await expect(row).not.toContainText('2026-08')
    await expect(row).not.toContainText('Mar 5, 2018')
    await testInfo.attach('pickerl-due-date-formats-de-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.setViewportSize({ width: 375, height: 812 })
    await page.goto('/vehicles/pickerl-due?filter_window=30')
    await page.waitForLoadState('networkidle')
    const card = page.locator('li', { hasText: 'W-PK05' }).last()
    await expect(card).toBeVisible()
    await expect(card).toContainText('08/2026')
    await expect(card).not.toContainText('2026-08')
    await card.scrollIntoViewIfNeeded()
    await expect(card).toBeInViewport()
    await testInfo.attach('pickerl-due-date-formats-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('EN: last inspection shows as DD/MM/YYYY and due month as MM/YYYY (AUT-1816)', async ({ page }, testInfo) => {
    await page.addInitScript(() => localStorage.setItem('acp:ui-language', 'en'))
    await mockGraceList(page)
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/vehicles/pickerl-due?filter_window=30')
    await page.waitForLoadState('networkidle')
    const row = page.locator('tr', { hasText: 'W-PK05' })
    await expect(row).toContainText('05/03/2018')
    await expect(row).toContainText('08/2026')
    await expect(row).not.toContainText('05.03.2018')
    await expect(row).not.toContainText('Mar 5, 2018')
    await testInfo.attach('pickerl-due-date-formats-en-desktop', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('status filter offers "In Nachfrist" and sends status=IN_GRACE to the API', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const browserErrors = collectBrowserErrors(page)
    const requestedStatuses: Array<string | null> = []
    await mockGraceList(page, requestedStatuses)

    await test.step('separates In Nachfrist, Bald fällig and Abgelaufen in the 30-day window', async () => {
      await page.goto('/vehicles/pickerl-due?filter_window=30')
      await page.waitForLoadState('networkidle')

      const graceRow = page.locator('tr, li', { hasText: 'W-PK05' }).last()
      await expect(graceRow).toContainText(DE_VEHICLES.pickerlDue.statusInGrace)
      await expect(graceRow).toContainText('31.12.2026')
      await expect(graceRow).toContainText('noch 25 Tage')
      await expect(page.getByText(DE_VEHICLES.pickerlDue.statusDueSoon).first()).toBeVisible()
      await expect(page.getByText(DE_VEHICLES.pickerlDue.statusOverdue).first()).toBeVisible()
      await expect(page.getByText('Überfällig')).toHaveCount(0)
      expect(browserErrors).toEqual([])
      await testInfo.attach('pickerl-due-grace-statuses-de-desktop', {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    await test.step('status filter sends status=IN_GRACE to the API', async () => {
      await page.goto('/vehicles/pickerl-due')
      await page.waitForLoadState('networkidle')
      await page.getByRole('combobox', { name: DE_VEHICLES.pickerlDue.statusAria, exact: true }).click()
      await page.getByRole('option', { name: DE_VEHICLES.pickerlDue.statusInGrace }).click()

      await expect(page.getByText('W-PK05').first()).toBeVisible()
      await expect(page.getByText('G-482UA')).toHaveCount(0)
      expect(requestedStatuses).toContain('IN_GRACE')
      expect(browserErrors).toEqual([])
      await testInfo.attach('pickerl-due-grace-filter-de', { body: await page.screenshot(), contentType: 'image/png' })
    })
  })
})

test.describe('Pickerl due list: compact phone consent badge and filter (AUT-1819)', () => {
  const consentRow = (id: string, plate: string, allowed: boolean) => ({
    id,
    make: 'Audi',
    model: 'A4',
    plate,
    customer: { first_name: 'Anna', last_name: plate, phone: '+43660111222', type: 'PRIVATE' },
    pickerl_due: { status: 'OVERDUE', due_month: '2026-01', warnings: [] },
    phone_consent_allowed: allowed,
    last_contacted_at: null,
    last_contact_channel: null,
    last_contact_by: null,
  })

  async function mockList(page: Page, seen: Array<string | null>) {
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due/export'), async (route) => {
      seen.push(`export:${new URL(route.request().url()).searchParams.get('phoneConsent')}`)
      await route.fulfill({ status: 200, contentType: 'text/csv', body: 'plate\n' })
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), async (route) => {
      const url = new URL(route.request().url())
      if (url.searchParams.get('status') === 'UNKNOWN') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse([], 0)) })
      }
      const filter = url.searchParams.get('phoneConsent')
      seen.push(filter)
      const all = [consentRow('v-yes', 'W-MIT-1', true), consentRow('v-no', 'W-OHNE-1', false)]
      const rows = filter === 'yes' ? [all[0]] : filter === 'no' ? [all[1]] : all
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockListResponse(rows, rows.length)) })
    })
  }

  // The phone column is not part of the mobile card layout, so the row comparison is a desktop scenario.
  for (const viewport of [{ name: 'desktop', width: 1280, height: 800 }]) {
    test(`row without consent shows a one-line badge, keeps the row height and stays readable (${viewport.name})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height })
      await mockList(page, [])
      await page.goto('/vehicles/pickerl-due')
      const without = page.getByRole('row').filter({ hasText: 'W-OHNE-1' })
      const withConsent = page.getByRole('row').filter({ hasText: 'W-MIT-1' })
      await expect(without.getByTestId('pickerl-no-consent-badge')).toHaveText(DE_VEHICLES.pickerlDue.noConsentBadge)
      await expect(without.getByText('+43660111222')).toBeVisible()
      await expect(withConsent.getByTestId('pickerl-no-consent-badge')).toHaveCount(0)

      const heightWithout = (await without.boundingBox())?.height ?? 0
      const heightWith = (await withConsent.boundingBox())?.height ?? 0
      expect(Math.abs(heightWithout - heightWith)).toBeLessThanOrEqual(4)
      // Only the phone cell is dimmed: plate and status keep full opacity.
      await expect(without.getByText('W-OHNE-1').first()).not.toHaveClass(/opacity-/)

      await without.getByTestId('pickerl-no-consent-badge').hover()
      await expect(page.getByRole('tooltip').getByText(DE_VEHICLES.pickerlDue.noPhoneConsentHint)).toBeVisible()
      await expect(page.getByRole('tooltip').getByText(DE_VEHICLES.pickerlDue.obtainConsentHint)).toBeVisible()
      // Phone cell height is one line, like the cell with a tel: link (no wrap of the hint).
      const phoneHeightWithout = (await without.getByTestId('pickerl-no-consent-badge').locator('xpath=ancestor::td[1]').boundingBox())?.height ?? 0
      const phoneHeightWith = (await withConsent.getByRole('link', { name: '+43660111222' }).locator('xpath=ancestor::td[1]').boundingBox())?.height ?? 0
      expect(Math.abs(phoneHeightWithout - phoneHeightWith)).toBeLessThanOrEqual(4)
      await page.mouse.move(0, 0)
      const contrast = await new AxeBuilder({ page }).include('table').withRules(['color-contrast']).analyze()
      expect(contrast.violations).toEqual([])
      await without.getByTestId('pickerl-no-consent-badge').hover()
      await testInfo.attach(`pickerl-due-no-consent-badge-de-${viewport.name}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 800 },
    { name: '375', width: 375, height: 800 },
  ]) {
  test(`filter Telefon-Einwilligung ja/nein sends phoneConsent to the list and the export (${viewport.name})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    const seen: Array<string | null> = []
    await mockList(page, seen)
    await page.goto('/vehicles/pickerl-due')
    await expect(page.getByText('W-OHNE-1', { exact: true }).first()).toBeVisible()

    await page.getByRole('combobox', { name: DE_VEHICLES.pickerlDue.phoneConsentAria }).click()
    await page.getByRole('option', { name: DE_VEHICLES.pickerlDue.phoneConsentYes }).click()
    await expect(page.getByText('W-MIT-1', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('W-OHNE-1', { exact: true }).first()).toHaveCount(0)
    expect(seen).toContain('yes')
    await testInfo.attach(`pickerl-due-consent-filter-yes-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.getByRole('button', { name: DE_VEHICLES.pickerlDue.exportCsv }).click()
    await expect.poll(() => seen).toContain('export:yes')

    await page.getByRole('combobox', { name: DE_VEHICLES.pickerlDue.phoneConsentAria }).click()
    await page.getByRole('option', { name: DE_VEHICLES.pickerlDue.phoneConsentNo }).click()
    const trigger = page.getByRole('combobox', { name: DE_VEHICLES.pickerlDue.phoneConsentAria })
    await expect(trigger).toHaveText(DE_VEHICLES.pickerlDue.phoneConsentNo)
    expect(await trigger.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    await expect(page.getByText('W-OHNE-1', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('W-MIT-1', { exact: true }).first()).toHaveCount(0)
    expect(seen).toContain('no')
    await testInfo.attach(`pickerl-due-consent-filter-no-de-${viewport.name}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
  }
})
