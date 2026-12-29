import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem, createMockVehicleStockRow } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import { trackErrors } from './utils/track-errors'
import { controlsOutsideTheirCard, controlsShorterThan44, expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout'

/** AUT-792: the vehicle detail header stacks on a phone, the Pickerl actions wrap inside the card and the tabs fit. */
const vehicle = {
  ...createMockVehicleListItem({
    id: 'veh-detail-phone',
    year: 2005,
    make: 'QA r8 Testmarke QA r8Z',
    model: 'Modell 0025',
    plate: 'W-792QA',
  }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: createMockCustomer({ first_name: 'Jane', last_name: 'Smith' }),
}

async function mockJson(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
}

async function openVehicle(page: Page, record: typeof vehicle = vehicle) {
  await mockJson(page, `/api/vehicles/${vehicle.id}`, record)
  await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
  await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
  await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
  await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

test.describe('Vehicle detail on a phone (AUT-792)', () => {
  for (const width of PHONE_WIDTHS) {
    test(`${width}px: title in at most 2 lines, actions below and fully visible, tabs stay on screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await openVehicle(page)

      const title = page.getByRole('heading', { level: 1 })
      const lineHeight = await title.evaluate((node) => parseFloat(getComputedStyle(node).lineHeight))
      expect((await title.boundingBox())!.height).toBeLessThanOrEqual(lineHeight * 2 + 1)

      // AUT-2492: below sm only Bearbeiten stays a button; Werkstattauftrag moved into the "..." menu.
      for (const name of [deVehicles.detail.aria.goBack, deVehicles.detail.editVehicle, deVehicles.detail.moreActions]) {
        const box = (await page.getByRole('button', { name }).first().boundingBox())!
        expect(box.x).toBeGreaterThanOrEqual(0)
        expect(box.x + box.width).toBeLessThanOrEqual(width)
        expect(box.height).toBeGreaterThanOrEqual(44)
        expect(box.width).toBeGreaterThanOrEqual(44)
      }
      const titleBox = (await title.boundingBox())!
      const editBox = (await page.getByRole('button', { name: deVehicles.detail.editVehicle }).boundingBox())!
      expect(editBox.y).toBeGreaterThanOrEqual(titleBox.y + titleBox.height)

      const tabs = page.getByRole('tablist').first()
      const tabsBox = (await tabs.boundingBox())!
      expect(tabsBox.x + tabsBox.width).toBeLessThanOrEqual(width)
      for (const tab of await tabs.getByRole('tab').all()) {
        const box = (await tab.boundingBox())!
        expect(box.x + box.width).toBeLessThanOrEqual(width)
      }

      await expectNoPageScroll(page)
    })
  }

  test('375px: the Pickerl actions wrap inside their card and are 44 px high', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 844 })
    await openVehicle(page)

    const section = page.getByText(deVehicles.pickerlSection.title).first().locator('xpath=ancestor::div[contains(@class,"border-t")][1]')
    await expect(section.getByRole('button', { name: deVehicles.pickerlSection.recordPickerl })).toBeVisible()
    await expect(section.getByRole('button', { name: deVehicles.pickerlSection.createOrder })).toBeVisible()
    expect(await controlsOutsideTheirCard(section.locator('xpath=ancestor::div[contains(@class,"rounded")][1]'))).toEqual([])
    expect(await controlsShorterThan44(section)).toEqual([])
    await expectNoPageScroll(page)
  })

  test('AUT-3644 WHEN "Fahrzeugdaten abrufen" is tapped at 375px THEN the confirmation dialog opens', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 844 })
    await ensureDefaultScopeContextHandshake(page)
    for (const path of ['/api/me/sites', '/api/saved-views', `/api/vehicles/${vehicle.id}/notices`, `/api/tyre-sets/by-vehicle/${vehicle.id}`, `/api/tyre-sets/by-customer/${vehicle.customer.id}`]) {
      await mockJson(page, path, [])
    }
    await mockJson(page, '/api/vehicles/identity-lookup', { available: true, suggestion: null })
    await openVehicle(page, { ...vehicle, vin: 'VF1AUT23100000009' })

    await page.getByRole('button', { name: deVehicles.detail.fetchData }).click()

    await expect(page.getByRole('alertdialog', { name: deVehicles.detail.fetchDataTitle })).toBeVisible()
    await testInfo.attach('aut3644-vehicle-fetch-data-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  // AUT-1818: the sticker action uses the same verb wording in the vehicle detail, in its dialog and in Strg+K.
  test('AUT-1818 WHEN the vehicle detail opens THEN the Pickerl action, its dialog and the Strg+K entry say "Neue Plakette eintragen"', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 1280, height: 900 })
    await ensureDefaultScopeContextHandshake(page)
    for (const path of ['/api/me/sites', '/api/saved-views', `/api/vehicles/${vehicle.id}/notices`, `/api/tyre-sets/by-vehicle/${vehicle.id}`, `/api/tyre-sets/by-customer/${vehicle.customer.id}`]) {
      await mockJson(page, path, [])
    }
    await mockJson(page, '/api/workshop/resources', [])
    // Strg+K also asks the server for "Plakette", shortly after the last key.
    await page.route(AutoCorePage.apiRouteMatcher('/api/search/stream'), (route) => route.fulfill({ contentType: 'application/x-ndjson', body: '' }))
    await openVehicle(page)

    const section = page.getByTestId('pickerl-section')
    const action = section.getByRole('button', { name: 'Neue Plakette eintragen' })
    await expect(action).toBeVisible()
    await expect(section.getByRole('button', { name: 'Pickerl erfasst' })).toHaveCount(0)
    await section.scrollIntoViewIfNeeded()
    await testInfo.attach('pickerl-vehicle-detail-record-action-de', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.press('ControlOrMeta+k')
    const searched = page.waitForResponse(/\/api\/search\/stream/)
    await page.getByPlaceholder('Teile, Kunden, Fahrzeuge, Aufträge…').fill('Plakette')
    await expect(page.getByRole('option', { name: /Neue Plakette eintragen/ })).toBeVisible()
    // Closing the palette would cancel a search that still runs.
    await (await searched).finished()
    await testInfo.attach('pickerl-vehicle-detail-cmdk-record-de', { body: await page.screenshot(), contentType: 'image/png' })
    await page.keyboard.press('Escape')

    await action.click()
    await expect(page.getByRole('dialog').getByRole('heading', { name: 'Neue Plakette eintragen' })).toBeVisible()
    await testInfo.attach('pickerl-vehicle-detail-record-dialog-de', { body: await page.screenshot(), contentType: 'image/png' })
    expect(errors).toEqual([])
  })

  // AUT-1760: the Pickerl records stay readable without cut-off values or sideways scroll at desktop, tablet and phone widths.
  for (const width of [1440, 768, 390]) {
    test(`AUT-1760 WHEN a vehicle with a long inspection station opens at ${width}px THEN no Pickerl value is cut off`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await ensureDefaultScopeContextHandshake(page)
      for (const path of ['/api/me/sites', '/api/saved-views', `/api/vehicles/${vehicle.id}/notices`, `/api/tyre-sets/by-vehicle/${vehicle.id}`, `/api/tyre-sets/by-customer/${vehicle.customer.id}`]) {
        await mockJson(page, path, [])
      }
      await page.setViewportSize({ width, height: 900 })
      await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
      await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
      await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [
        {
          id: 'insp-1760-1',
          inspected_on: '2026-03-01T00:00:00.000Z',
          plaketten_valid_until_month: 3,
          plaketten_valid_until_year: 2027,
          station_name: 'Prüfstelle Autohaus Mustermann Wien Nord GmbH',
          source: 'EBV_IMPORTED',
        },
      ])
      await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
      await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
      await page.goto(`/vehicles/${vehicle.id}`)

      const entry = page.getByTestId('pickerl-record')
      await expect(entry).toContainText('Prüfstelle Autohaus Mustermann Wien Nord GmbH')
      await expect(entry).toContainText(deVehicles.pickerlSection.sourceEbv)
      await expect(entry).toContainText('01.03.2026')
      await expect(entry).toContainText('03/2027')
      expect(await entry.evaluate((node) => [...node.querySelectorAll<HTMLElement>('*')].filter((n) => n.scrollWidth > n.clientWidth + 1).length)).toBe(0)
      const box = (await entry.boundingBox())!
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      if (width === 390) await expectNoPageScroll(page)
      await entry.scrollIntoViewIfNeeded()
      await testInfo.attach(`pickerl-records-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  // AUT-3650: holder, phone and open notices lead the file; open orders start on the second screen at the latest.
  for (const { width, height } of [{ width: 390, height: 844 }, { width: 768, height: 1024 }]) {
    test(`AUT-3650 WHEN the vehicle opens at ${width}x${height} THEN holder, phone and notices show without scrolling and orders follow`, async ({ page }, testInfo) => {
      const errors = trackErrors(page)
      await ensureDefaultScopeContextHandshake(page)
      for (const path of ['/api/me/sites', '/api/saved-views', `/api/tyre-sets/by-vehicle/${vehicle.id}`, `/api/tyre-sets/by-customer/${vehicle.customer.id}`]) {
        await mockJson(page, path, [])
      }
      await page.setViewportSize({ width, height })
      await mockJson(page, `/api/vehicles/${vehicle.id}`, {
        ...vehicle,
        customer: { ...vehicle.customer, phone: '+43 660 1234567' },
        open_due_dates: [{ id: 'due-1', title: 'Jahresservice', due_date: '2030-11-30', due_mileage: null, external_ref: null, source: 'MANUAL' }],
        workshop_orders: [{ id: 'wo-3650', order_number: 'WO-2026-3650', status: 'IN_PROGRESS', createdAt: '2026-08-10T10:00:00.000Z', tasks: [] }],
      })
      await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, {
        data: [{ id: 'n-1', vehicle_id: vehicle.id, type: 'WARNING', status: 'OPEN', title: 'Batterie schwach', body: null, external_ref: null, due_date: null, resolved_at: null, resolution_reason: null, resolution_note: null, workshop_order_id: null, workshop_order_number: null }],
        open_count: 1,
      })
      await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
      await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
      await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
      await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })
      await page.goto(`/vehicles/${vehicle.id}`)

      await expect(page.getByTestId('vehicle-customer-link')).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole('link', { name: /\+43 660 1234567/ })).toBeInViewport({ ratio: 1 })
      await expect(page.getByText('Batterie schwach')).toBeInViewport({ ratio: 1 })
      const order = page.getByRole('link', { name: /WO-2026-3650/ })
      await expect(order).toBeVisible()
      await expect.poll(async () => Math.round((await order.boundingBox())?.y ?? Infinity)).toBeLessThan(height * 2)
      await expectNoPageScroll(page)
      await testInfo.attach(`aut-3650-vehicle-first-screen-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
      expect(errors).toEqual([])
    })
  }

  // AUT-659 scenario 5: the vehicle stock detail (token and PageHeader migration) keeps the phone layout.
  test('WHEN the vehicle stock detail opens at 375px THEN there is no horizontal scroll and targets are at least 44px', async ({ page }, testInfo) => {
    const stock = createMockVehicleStockRow({ id: 'stock-phone-1' })
    await mockJson(page, `/api/vehicle-stock/${stock.id}`, {
      ...stock,
      cost_basis: '12345.60',
      key_number: null,
      registration_certificate_no: null,
      reserved_for_customer_id: null,
      reserved_for_customer: null,
      location_id: null,
      ledger_entries: [{ id: 'l1', entry_type: 'PURCHASE', amount: '12345.60' }],
      purchases: [],
      sales: [],
      workshop_orders: [],
    })
    await mockJson(page, `/api/vehicle-stock/${stock.id}/test-drives`, { data: [] })
    await page.setViewportSize({ width: 375, height: 844 })
    await page.goto(`/vehicle-stock/${stock.id}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    for (const name of [deVehicleStock.stockDetail.backAria, deVehicleStock.listing.title, deVehicleStock.stockDetail.stockPrep, deVehicleStock.stockDetail.sell]) {
      const box = (await page.getByRole('button', { name }).first().boundingBox())!
      expect(box.x + box.width, name).toBeLessThanOrEqual(375)
      expect(box.height, name).toBeGreaterThanOrEqual(44)
    }
    await expectNoPageScroll(page)
    await testInfo.attach('vehicle-stock-detail-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  // AUT-1065: WHEN the vehicle work-order tab renders at 375px THEN every status badge shows its full label.
  test('WHEN the vehicle work-order tab renders at 375px THEN every status badge shows its full label', async ({ page }, testInfo) => {
    const vehicleWithOrders = {
      ...vehicle,
      workshop_orders: [
        {
          id: 'wo-1065-1',
          order_number: 'WO-2026-1065',
          status: 'IN_PROGRESS',
          createdAt: '2026-08-10T10:00:00.000Z',
          scheduled_start_at: '2026-08-12T06:00:00.000Z',
          odometer: 145000,
          reported_issue: 'Beim Bremsen ein metallisches Schleifgeräusch vorne links, seit etwa zwei Wochen',
          tasks: [
            { title: 'Ölservice', line_items: [] },
            { title: 'Bremsbeläge und Bremsscheiben vorne erneuern', line_items: [{ quantity: 2, unit_price: 75 }] },
          ],
        },
        {
          id: 'wo-1065-2',
          order_number: 'WO-2026-1066',
          status: 'COMPLETED',
          createdAt: '2026-08-09T10:00:00.000Z',
          odometer: 130500,
          tasks: [{ title: 'Klimaservice', line_items: [{ quantity: 1, unit_price: 240 }] }],
        },
      ],
    }

    await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicleWithOrders)
    await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null })
    await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
    await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
    await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })

    await page.setViewportSize({ width: 375, height: 844 })
    await page.goto(`/vehicles/${vehicle.id}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    await page.getByRole('tab', { name: deVehicles.detail.tabs.serviceOrders }).click()

    const panel = page.getByRole('tabpanel')
    for (const label of ['In Bearbeitung', 'Abgeschlossen']) {
      const badge = panel.getByText(label, { exact: true })
      await expect(badge).toBeVisible()
      const metrics = await badge.evaluate((el) => {
        const box = el.getBoundingClientRect()
        const scrollParent = el.closest('[role="region"]')
        const parentBox = scrollParent?.getBoundingClientRect()
        return {
          right: box.right,
          left: box.left,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          parentRight: parentBox ? parentBox.right : null,
          text: el.textContent?.trim() ?? '',
        }
      })
      expect(metrics.text).toBe(label)
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1)
      expect(metrics.right).toBeLessThanOrEqual(375)
      if (metrics.parentRight !== null) {
        expect(metrics.right).toBeLessThanOrEqual(metrics.parentRight + 1)
      }
    }

    await expect(panel.getByText('Ölservice, Bremsbeläge und Bremsscheiben vorne erneuern')).toBeVisible()
    await expect(panel.getByText('145.000 km')).toBeVisible()
    const search = panel.getByRole('searchbox', { name: deVehicles.detail.work.search })
    await expect.poll(async () => Math.round((await search.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await search.fill('Bremse')
    await expect(panel.getByText('WO-2026-1065')).toBeVisible()
    await expect(panel.getByText('WO-2026-1066')).toHaveCount(0)
    await expectNoPageScroll(page)
    await testInfo.attach('vehicle-work-orders-search-de-375', { body: await page.screenshot(), contentType: 'image/png' })
    await search.fill('')

    await expectNoPageScroll(page)
    await testInfo.attach('vehicle-work-orders-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    // AUT-3637: reload, so the sidebar is expanded as on a fresh desktop visit and the table is at its narrowest.
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.reload()
    await page.getByRole('tab', { name: deVehicles.detail.tabs.serviceOrders }).click()
    const serviceOrderHeader = panel.getByRole('columnheader', { name: deVehicles.detail.tables.serviceOrderNumber })
    await expect(serviceOrderHeader).toBeVisible()
    await serviceOrderHeader.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await expect(serviceOrderHeader).toBeInViewport()
    await expect(panel.getByText('WO-2026-1065')).toBeInViewport()
    await expect(panel.getByText('WO-2026-1066')).toBeInViewport()
    await expect(panel.getByText('In Bearbeitung', { exact: true })).toBeInViewport()
    await expect(panel.getByText('Abgeschlossen', { exact: true })).toBeInViewport()
    // AUT-3637: mileage, work and the total fit next to each other without scrolling the table.
    await expect(panel.getByText('145.000 km')).toBeInViewport()
    await expect(panel.getByRole('cell', { name: /150,00/ })).toBeInViewport({ ratio: 1 })
    await testInfo.attach('vehicle-work-orders-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  // AUT-1110: WHEN Fahrzeug detail → Beteiligte is opened at 375 and 390 THEN Beenden is visible without page overflow.
  test('WHEN Fahrzeug detail → Beteiligte is opened at 375 and 390 THEN Beenden is visible inside the viewport without page overflow', async ({ page }, testInfo) => {
    const activeParty = {
      id: 'party-1110-1',
      vehicle_id: vehicle.id,
      customer_id: 'cust-1110',
      role: 'BILL_TO',
      valid_from: '2026-01-01',
      valid_to: '2026-06-30',
      source: 'MANUAL',
      notes: null,
      is_active: true,
      customer: {
        id: 'cust-1110',
        type: 'COMPANY',
        company_name: 'Werkstattservice-Musterbetrieb GmbH',
        first_name: 'Maria',
        last_name: 'Musterfrau',
      },
      createdAt: '2026-01-01T08:00:00.000Z',
      updatedAt: '2026-01-01T08:00:00.000Z',
    }

    await page.route(AutoCorePage.apiRouteMatcher('/api/auth/session'), (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          userId: 'user-1',
          email: 'owner@example.invalid',
          activeTenant: { id: 'tenant-1', name: 'Test Workshop', slug: 'test-workshop' },
          activeRole: 'OWNER',
          activeSiteId: null,
          memberships: [],
          locale: 'de',
          effectiveLocale: 'de',
          defaultLocale: 'de',
          formatLocale: 'de-AT',
          effectiveCapabilities: null,
        }),
      }),
    )
    await mockJson(page, `/api/vehicles/${vehicle.id}`, vehicle)
    await mockJson(page, `/api/vehicles/${vehicle.id}/parties`, { data: [activeParty], suggested_bill_to: null })
    await mockJson(page, `/api/vehicles/${vehicle.id}/inspection-records`, [])
    await mockJson(page, `/api/vehicles/${vehicle.id}/pickerl-open-order`, null)
    await mockJson(page, '/api/inspection-source-connections', { data: [{ id: 'conn-1' }] })

    for (const width of PHONE_WIDTHS) {
      await page.setViewportSize({ width, height: 844 })
      await page.goto(`/vehicles/${vehicle.id}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

      const endButton = page.getByRole('button', { name: deVehicles.parties.end, exact: true }).first()
      await expect(endButton).toBeVisible()
      await endButton.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
      await expect(endButton).toBeInViewport()
      const card = page.getByText(deVehicles.parties.title, { exact: true }).locator('xpath=ancestor::div[contains(@class,"rounded")][1]')
      await expect(card.getByText(deEnums.vehiclePartyRole.BILL_TO, { exact: true })).toBeVisible()
      const cardBox = (await card.boundingBox())!
      const box = (await endButton.boundingBox())!
      expect(box.x, `Beenden starts off-screen at ${width}px`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `Beenden extends past card at ${width}px`).toBeLessThanOrEqual(cardBox.x + cardBox.width)
      expect(box.x + box.width, `Beenden extends past ${width}px`).toBeLessThanOrEqual(width)
      expect(box.height, `Beenden touch target at ${width}px`).toBeGreaterThanOrEqual(44)
      const bottomNav = page.locator('nav[aria-label]').last()
      if (await bottomNav.isVisible()) {
        const navBox = (await bottomNav.boundingBox())!
        expect(box.y + box.height, `Beenden is covered by bottom nav at ${width}px`).toBeLessThanOrEqual(navBox.y)
      }
      await expectNoPageScroll(page)

      await testInfo.attach(`vehicle-parties-de-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    }

    await page.setViewportSize({ width: 1280, height: 800 })
    const endButtonDesktop = page.getByRole('button', { name: deVehicles.parties.end, exact: true }).first()
    await expect(endButtonDesktop).toBeVisible()
    await endButtonDesktop.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }))
    await expect(endButtonDesktop).toBeInViewport()
    await expect(page.getByText(deEnums.vehiclePartyRole.BILL_TO, { exact: true })).toBeInViewport()
    await expectNoPageScroll(page)

    await testInfo.attach('vehicle-parties-de-1280', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  test('AUT-3649 WHEN the Dokumente tab is opened at 375px THEN files and order photos are listed and a new one can be added', { tag: '@mobile' }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await page.setViewportSize({ width: 375, height: 844 })
    const documents = [
      {
        id: 'doc-1',
        category: 'OTHER',
        fileName: 'zulassungsschein.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 12,
        uploadedAt: '2026-01-05T09:30:00.000Z',
        uploadedBy: 'Sabine Berater',
        deletedAt: null,
        deletedBy: null,
        workshopOrderId: null,
        workshopOrderNumber: null,
        previousHolder: true,
      },
    ]
    const photos = [
      {
        id: 'media-1',
        source: 'CHECK_IN',
        taskTitle: null,
        workshopOrderId: 'wo-1',
        workshopOrderNumber: 'WO-2026-0051',
        mimeType: 'image/jpeg',
        uploadedAt: '2026-01-05T08:00:00.000Z',
        uploadedBy: 'Tom Mechanik',
      },
    ]
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/documents`), (route) => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { documents, photos } })
      documents.unshift({ ...documents[0], id: 'doc-2', category: 'PHOTO', fileName: 'hagel.jpg', mimeType: 'image/jpeg', previousHolder: false })
      return route.fulfill({ status: 201, json: documents[0] })
    })
    await ensureDefaultScopeContextHandshake(page)
    await mockJson(page, `/api/vehicles/${vehicle.id}/notices`, { data: [] })
    await mockJson(page, `/api/tyre-sets/by-vehicle/${vehicle.id}`, [])
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/identity-lookup'), (route) => route.fulfill({ json: { data: [] } }))
    await openVehicle(page)
    await page.getByRole('tab', { name: deVehicles.detail.tabs.documents }).tap()

    const panel = page.getByTestId('vehicle-documents')
    await expect(panel.getByRole('button', { name: deWorkshop.orderDocuments.camera })).toBeVisible()
    await panel.getByTestId('order-document-file-input').setInputFiles({ name: 'hagel.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('a') })
    await expect(panel.getByTestId('order-document')).toHaveCount(2)
    await expect(panel.getByText(deWorkshop.orderDocuments.previousHolder, { exact: true })).toHaveCount(1)
    await expect(panel.getByRole('link', { name: 'Auftrag WO-2026-0051' })).toBeVisible()

    expect(await controlsShorterThan44(panel)).toEqual([])
    await expectNoPageScroll(page)
    expect(errors).toEqual([])
    await panel.scrollIntoViewIfNeeded()
    await testInfo.attach('vehicle-documents-de-375', { body: await panel.screenshot(), contentType: 'image/png' })
  })
})
