import { test, expect, type Page, type TestInfo } from '@playwright/test'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockCustomer, createMockCustomerDetailResponse, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { mockDetailPageSections } from './utils/detail-page-defaults'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import { mockEstimateSignatureReads, mockJson } from './utils/workshop-order-page-mocks'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }

/** AUT-1918: "Neuer Kostenvoranschlag" from the list, Cmd+K and customer/vehicle context, without intake values. */
const CUSTOMER_ID = '11111111-1111-4111-8111-111111111111'
const VEHICLE_ID = '22222222-2222-4222-8222-222222222222'
const ORDER_ID = 'order-quote-1'
const TASK_ID = 'task-quote-1'
const LINK = `/workshop/estimates?action=estimate.create&quoteCustomerId=${CUSTOMER_ID}&quoteVehicleId=${VEHICLE_ID}`

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function attach(testInfo: TestInfo, name: string, page: Page) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

function estimateWithVersion(version: number) {
  return {
    id: 'est-1',
    workshop_order_id: ORDER_ID,
    estimate_number: 'KV-2026-0011',
    year: 2026,
    created_at: '2026-10-10T08:00:00.000Z',
    versions: [
      {
        id: `v${version}`,
        version,
        status: 'DRAFT',
        sent_at: null,
        valid_from: null,
        valid_until: null,
        total_net: null,
        total_tax: null,
        total_gross: null,
        snapshot_sha256: null,
        legal_text_version: null,
        retain_until: null,
        legal_hold: false,
        pdf_generated_at: null,
        pdf_generation_error: null,
      },
    ],
    overrun_warning: null,
    send_enabled: true,
    overrun_threshold_pct: '15.00',
  }
}

/** Background reads of the shell, customer and order page. Lowest priority (context routes): every other mock wins. */
async function mockBackgroundReads(page: Page) {
  await page.context().route(/\/api\//, (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: { data: [] } }) : route.fallback(),
  )
  await mockDetailPageSections(page, `/workshop/orders/${ORDER_ID}`)
  await mockEstimateSignatureReads(page)
  await mockJson(page, '/api/me/sites', [])
  await mockJson(page, '/api/saved-views', [])
  await mockJson(page, '/api/stock-transfers/open-steps', { count: 0 })
  await mockJson(page, '/api/finance/receivables', { data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25, totalCount: 0 } })
  await mockJson(page, `/api/customers/${CUSTOMER_ID}/privacy-declarations`, { controllers: [] })
  await mockJson(page, '/api/workshop/estimates/v1', {
    ...estimateWithVersion(1).versions[0],
    estimate_id: 'est-1',
    estimate_number: 'KV-2026-0011',
    workshop_order_id: ORDER_ID,
    draft_preview: { lines: [], totals: { total_net: '0.00', total_tax: '0.00', total_gross: '0.00' } },
  })
  await mockJson(page, `/api/workshop/orders/${ORDER_ID}/check-in`, null)
  await mockJson(page, `/api/vehicles/${VEHICLE_ID}`, createMockVehicleListItem({ id: VEHICLE_ID, year: 2019, make: 'VW', model: 'Golf', plate: 'W-12345AB' }))
  await mockJson(page, `/api/vehicles/${VEHICLE_ID}/pickerl-open-order`, null)
}

async function mockQuoteApis(
  page: Page,
  quoteResponse: { status: number; body: unknown },
  version = 1,
  target: Record<string, string> = { target: 'NEW_ORDER' },
) {
  const posted: unknown[] = []
  let taskCreated = false
  await mockCursorList(page, { path: '/api/workshop/estimates', rows: [] })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates'), (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    posted.push(route.request().postDataJSON())
    return route.fulfill(json(quoteResponse.body, quoteResponse.status))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/estimates/quote-target'), (route) => route.fulfill(json(target)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${CUSTOMER_ID}`), (route) =>
    route.fulfill(
      json(
        createMockCustomerDetailResponse({
          id: CUSTOMER_ID,
          first_name: 'Max',
          last_name: 'Mustermann',
          vehicles: [
            { id: VEHICLE_ID, make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345AB', vin: null },
          ] as never,
        }),
      ),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/tasks`), (route) => {
    taskCreated = true
    return route.fulfill(json({ id: TASK_ID, title: 'Kostenvoranschlag' }, 201))
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/estimates`), (route) =>
    route.fulfill(json({ data: [estimateWithVersion(version)] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) =>
    route.fulfill(
      json(
        createMockWorkshopOrder({
          id: ORDER_ID,
          order_number: 'WO-2026-0900',
          status: 'INTAKE',
          reported_issue: '',
          customer: createMockCustomer({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Mustermann' }),
          vehicle: { id: VEHICLE_ID, make: 'VW', model: 'Golf', year: 2019, plate: 'W-12345AB' },
          tasks: taskCreated
            ? [{ id: TASK_ID, title: 'Kostenvoranschlag', done: false, status: 'NOT_STARTED', lineItems: [], mechanicNotes: '' }]
            : [],
        }),
      ),
    ),
  )
  return posted
}

test.describe('Neuer Kostenvoranschlag (AUT-1918)', () => {
  const LOCALES = [
    {
      lang: 'de',
      dialog: 'Neuer Kostenvoranschlag',
      hint: 'Legt einen Werkstattauftrag (Annahme) mit KVA-Entwurf an.',
      submit: 'Auftrag mit KVA anlegen',
      toast: 'Kostenvoranschlag KV-2026-0011 angelegt',
      vehicle: 'Fahrzeug',
      search: 'Arbeit oder Teilenummer suchen…',
    },
    {
      lang: 'en',
      dialog: 'New estimate',
      hint: 'Creates a workshop order (intake) with an estimate draft.',
      submit: 'Create order with estimate',
      toast: 'Estimate KV-2026-0011 created',
      vehicle: 'Vehicle',
      search: 'Search labor or part number...',
    },
  ]

  // New order and reuse of an open order, per language.
  const CASES = LOCALES.flatMap((locale) => [
    { locale, reused: false, version: 1, toast: locale.toast },
    {
      locale,
      reused: true,
      version: 2,
      toast:
        locale.lang === 'de'
          ? 'Kostenvoranschlag KV-2026-0011 in Auftrag WO-2026-0900 angelegt'
          : 'Estimate KV-2026-0011 created in order WO-2026-0900',
    },
  ])

  for (const { locale, reused, version, toast } of CASES) {
    const kind = reused ? 'reused' : 'created'
    test(`context link shows the hint, ${kind} order names the KV number in the toast and marks the KVA card (${locale.lang})`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 800 })
      if (locale.lang === 'en') await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
      const posted = await mockQuoteApis(
        page,
        {
          status: 201,
          body: {
            orderId: ORDER_ID,
            orderNumber: 'WO-2026-0900',
            estimateId: 'est-1',
            estimateNumber: 'KV-2026-0011',
            version,
            reused,
            estimateCreated: true,
          },
        },
        version,
      )
      await new AutoCorePage(page, '').navigate(LINK)

      const dialog = page.getByRole('dialog', { name: locale.dialog })
      await expect(dialog).toBeVisible()
      await expect(dialog.getByText(locale.hint)).toBeVisible()
      await expect(dialog.getByRole('combobox', { name: locale.vehicle })).toContainText('W-12345AB')
      await expect(dialog.getByLabel(/Kilometerstand|Tankfüllung|Titel|Notiz|Title|Note|Mileage/)).toHaveCount(0)
      if (!reused) await attach(testInfo, `estimate-new-dialog-prefilled-${locale.lang}-1280`, page)

      await dialog.getByRole('button', { name: locale.submit }).click()

      await expect(page.getByText(toast)).toBeVisible()
      const card = page.getByTestId(`estimate-version-${version}`)
      await expect(card).toBeVisible()
      if (!reused) await expect(page.getByRole('combobox', { name: locale.search })).toBeFocused()
      // The anchor survives the cursor placement and the card stays in view and marked.
      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}#estimate-version-${version}$`))
      await expect(card).toHaveClass(/ring-2/)
      await expect(card).toBeInViewport()
      expect(posted).toEqual([{ customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, requested_by_customer: true }])
      await attach(testInfo, `estimate-new-toast-${kind}-${locale.lang}-1280`, page)
    })
  }

  test('shows the server error in the dialog and stays on the list', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockQuoteApis(page, {
      status: 409,
      body: {
        code: 'VEHICLE_HAS_ACTIVE_ORDER',
        message: 'Vehicle already has active order WO-2026-0007',
        orderId: 'order-open-1',
        orderNumber: 'WO-2026-0007',
      },
    })
    await new AutoCorePage(page, '').navigate(LINK)

    const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
    await dialog.getByRole('button', { name: 'Auftrag mit KVA anlegen' }).click()

    await expect(dialog.getByRole('alert')).toContainText('WO-2026-0007')
    await expect(dialog.getByRole('alert')).not.toContainText('{{')
    await expect(page).toHaveURL(/\/workshop\/estimates/)
    await attach(testInfo, 'estimate-new-error-de-1280', page)
  })

  test('the list offers the action at 375px with a 44px target and an empty customer choice', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await mockQuoteApis(page, { status: 201, body: {} })
    await new AutoCorePage(page, '').navigate('/workshop/estimates')

    const button = page.getByRole('button', { name: 'Neuer Kostenvoranschlag' })
    await expect(button).toBeVisible()
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await button.click()

    const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
    await expect(dialog.getByText('Zuerst Kunde wählen')).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Auftrag mit KVA anlegen' })).toBeDisabled()
    await expectNoPageScroll(page)
    await expect(dialog.getByText('Legt einen Werkstattauftrag (Annahme) mit KVA-Entwurf an.')).toBeVisible()
    await attach(testInfo, 'estimate-new-dialog-empty-de-375', page)
  })

  async function expectPrefilledDialog(page: Page) {
    const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
    await expect(page).toHaveURL(/\/workshop\/estimates/)
    await expect(dialog.getByText('Max Mustermann')).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: 'Fahrzeug' })).toContainText('W-12345AB')
  }

  async function mockVehicleDetail(page: Page) {
    const vehicle = {
      ...createMockVehicleListItem({ id: VEHICLE_ID, year: 2019, make: 'VW', model: 'Golf', plate: 'W-12345AB' }),
      sales_orders: [],
      workshop_orders: [],
      invoices: [],
      customer: createMockCustomer({ id: CUSTOMER_ID, first_name: 'Max', last_name: 'Mustermann' }),
    }
    const get = (path: string, body: unknown) =>
      page.route(AutoCorePage.apiRouteMatcher(path), (route) =>
        route.request().method() === 'GET' ? route.fulfill(json(body)) : route.fallback(),
      )
    await get(`/api/vehicles/${VEHICLE_ID}`, vehicle)
    await get(`/api/vehicles/${VEHICLE_ID}/parties`, { data: [], suggested_bill_to: null })
    await get(`/api/vehicles/${VEHICLE_ID}/inspection-records`, [])
    await get(`/api/vehicles/${VEHICLE_ID}/pickerl-open-order`, null)
  }

  for (const width of [375]) {
    test(`vehicle detail offers Neuer Kostenvoranschlag and opens the prefilled dialog at ${width}px`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width, height: 844 })
      await mockQuoteApis(page, { status: 201, body: {} })
      await mockVehicleDetail(page)
      await new AutoCorePage(page, '').navigate(`/vehicles/${VEHICLE_ID}`)

      // AUT-2492: below sm the action sits in the "..." menu.
      await page.getByRole('button', { name: deVehicles.detail.moreActions }).click()
      const item = page.getByRole('menuitem', { name: 'Neuer Kostenvoranschlag' })
      await expect(item).toBeVisible()
      expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44 - (width > 600 ? 8 : 0))
      await attach(testInfo, `estimate-new-vehicle-detail-de-${width}`, page)
      await item.click()

      await expectPrefilledDialog(page)
      await attach(testInfo, `estimate-new-vehicle-dialog-de-${width}`, page)
    })
  }

  const CUSTOMER_PATH = `/customers/${CUSTOMER_ID}`
  const CREATED = { orderId: ORDER_ID, orderNumber: 'WO-2026-0900', estimateId: 'est-1', estimateNumber: 'KV-2026-0011', version: 1, reused: false, estimateCreated: true }

  async function openFromCustomer(page: Page, width: number, body: unknown = CREATED, target?: Record<string, string>) {
    await page.setViewportSize({ width, height: width === 375 ? 844 : 800 })
    const posted = await mockQuoteApis(page, { status: 201, body }, 1, target)
    await new AutoCorePage(page, '').navigate(CUSTOMER_PATH)
    const button = page.getByRole('button', { name: 'Neuer Kostenvoranschlag' })
    await expect(button).toBeVisible()
    await button.click()
    const dialog = page.getByRole('dialog', { name: 'Neuer Kostenvoranschlag' })
    await expect(dialog.getByText('Max Mustermann')).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: 'Fahrzeug' })).toContainText('W-12345AB')
    return { dialog, posted }
  }

  for (const width of [375, 1280]) {
    test(`customer detail opens the dialog over the customer page without a URL change at ${width}px`, async ({ page }, testInfo) => {
      const { dialog } = await openFromCustomer(page, width)

      await expect(page).toHaveURL(new RegExp(`${CUSTOMER_PATH}$`))
      await expect(page).not.toHaveURL(/quoteCustomerId|\/workshop\/estimates/)
      await expect(dialog.getByRole('combobox', { name: 'Fahrzeug' })).toContainText('W-12345AB')
      await expect(dialog.getByText('Legt einen Werkstattauftrag (Annahme) mit KVA-Entwurf an.')).toBeVisible()
      await attach(testInfo, `estimate-new-customer-dialog-de-${width}`, page)
    })

    test(`Abbrechen returns to the customer page at ${width}px`, async ({ page }, testInfo) => {
      const { dialog } = await openFromCustomer(page, width)

      await dialog.getByRole('button', { name: 'Abbrechen' }).click()

      await expect(dialog).toBeHidden()
      await expect(page).toHaveURL(new RegExp(`${CUSTOMER_PATH}$`))
      await expect(page.getByRole('heading', { level: 1 })).toContainText('Max Mustermann')
      await attach(testInfo, `estimate-new-customer-cancel-de-${width}`, page)
    })

    test(`saving from the customer page opens the new KVA at ${width}px`, async ({ page }, testInfo) => {
      const { dialog, posted } = await openFromCustomer(page, width)

      await dialog.getByRole('button', { name: 'Auftrag mit KVA anlegen' }).click()

      await expect(page).toHaveURL(new RegExp(`/workshop/orders/${ORDER_ID}#estimate-version-1$`))
      await expect(page.getByTestId('estimate-version-1')).toBeVisible()
      expect(posted).toEqual([{ customerId: CUSTOMER_ID, vehicleId: VEHICLE_ID, requested_by_customer: true }])
      await attach(testInfo, `estimate-new-customer-saved-de-${width}`, page)
    })

    test(`the customer remove button is named Kunde entfernen at ${width}px`, async ({ page }, testInfo) => {
      const { dialog } = await openFromCustomer(page, width)

      const remove = dialog.getByRole('button', { name: 'Kunde entfernen' })
      // Keyboard path (Tab from the customer picker) so the focus ring renders.
      await dialog.getByRole('combobox').first().focus()
      await page.keyboard.press('Tab')
      await expect(remove).toBeFocused()
      await expect(remove).toHaveAttribute('type', 'button')
      await expect(dialog.getByRole('button', { name: 'Kundenfilter entfernen' })).toHaveCount(0)
      await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toHaveAttribute('type', 'button')
      await testInfo.attach(`estimate-new-customer-remove-de-${width}`, { body: await dialog.screenshot(), contentType: 'image/png' })
    })
  }

  test('customer detail names the open order, and the result matches (AUT-2843, 375px)', async ({ page }, testInfo) => {
    const problems = trackErrors(page)
    await mockBackgroundReads(page)
    const opened = { ...CREATED, reused: true, estimateCreated: false }
    const { dialog } = await openFromCustomer(page, 375, opened, {
      target: 'EXISTING_ESTIMATE',
      orderNumber: 'WO-2026-0900',
      estimateNumber: 'KV-2026-0011',
    })

    await expect(dialog.getByText('Öffnet KV-2026-0011 in Auftrag WO-2026-0900, kein neuer KVA')).toBeVisible()
    await expectNoPageScroll(page)
    await attach(testInfo, 'estimate-new-open-order-de-375', page)
    await dialog.getByRole('button', { name: 'KVA öffnen' }).click()

    await expect(page.getByText('Kostenvoranschlag KV-2026-0011 in Auftrag WO-2026-0900 geöffnet')).toBeVisible()
    await expect(page.getByTestId('estimate-version-1')).toBeVisible()
    expect(problems).toEqual([])
  })

  test('Strg+K offers Neuer Kostenvoranschlag with the customer of the open record', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await mockQuoteApis(page, { status: 201, body: {} })
    await new AutoCorePage(page, '').navigate(`/customers/${CUSTOMER_ID}`)
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    await page.keyboard.press('ControlOrMeta+k')
    const input = page.getByPlaceholder(deNav.globalSearch.placeholder)
    await expect(input).toBeVisible()
    await input.fill('Kostenvoranschlag')
    const item = page.getByRole('option', { name: /Neuer Kostenvoranschlag/ })
    await expect(item).toBeVisible()
    await attach(testInfo, 'estimate-new-palette-de-1280', page)
    await item.click()

    await expectPrefilledDialog(page)
    await attach(testInfo, 'estimate-new-palette-dialog-de-1280', page)
  })
})
