import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { trackErrors } from './utils/track-errors'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockNovaSaleVehicle, novaSaleUrl } from './helpers/vehicle-sale-nova-mock'
import { createMockCustomer, createMockInventoryItem, createMockListResponse, createMockVehicleListItem, createMockWorkshopOrder } from './utils/mock-factories'
import { expectNoPageScroll, PHONE_WIDTHS } from './utils/phone-layout'
import deCommon from '../../../locales/de/common.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/** AUT-1064: controls outside Button/Input/Select stay at least 44px on a phone, and enabled pagination stays readable. */
const PHONE = { width: 375, height: 812 }
const DESKTOP = { width: 1280, height: 800 }
const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function box(locator: Locator) {
  await locator.scrollIntoViewIfNeeded()
  const measured = await locator.boundingBox()
  expect(measured).toBeTruthy()
  return measured!
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

/** The whole box sits in the area that is not covered by the sticky header or the phone nav. */
async function visibleFrame(locator: Locator) {
  return locator.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    const header = document.querySelector('#main-content > header')
    const nav = document.querySelector('[data-phone-nav]')
    const topLimit = header ? header.getBoundingClientRect().bottom : 0
    const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight
    const bottomLimit = navTop > 0 && navTop < window.innerHeight ? navTop : window.innerHeight
    const opacity = Number(getComputedStyle(element).opacity)
    let ancestor = element.parentElement
    let ancestorOpacity = 1
    while (ancestor) {
      ancestorOpacity *= Number(getComputedStyle(ancestor).opacity)
      ancestor = ancestor.parentElement
    }
    const fully =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.top >= topLimit - 1 &&
      rect.bottom <= bottomLimit + 1 &&
      rect.left >= -1 &&
      rect.right <= window.innerWidth + 1
    return {
      fully,
      opacity,
      ancestorOpacity,
      tag: element.tagName,
      text: element.textContent?.trim().slice(0, 40),
      top: rect.top,
      bottom: rect.bottom,
      topLimit,
      bottomLimit,
    }
  })
}

async function assertFullyOnScreen(locator: Locator) {
  const frame = await visibleFrame(locator)
  expect(frame.fully, JSON.stringify(frame)).toBe(true)
  expect(frame.opacity * frame.ancestorOpacity, JSON.stringify(frame)).toBeGreaterThanOrEqual(0.5)
}

/** Scroll the element so it sits entirely between the sticky header and the phone nav, then assert it. */
async function scrollFullyAboveNav(locator: Locator) {
  await locator.evaluate((element) => {
    const header = document.querySelector('#main-content > header')
    const nav = document.querySelector('[data-phone-nav]')
    const topLimit = (header ? header.getBoundingClientRect().bottom : 0) + 8
    const navTop = nav ? nav.getBoundingClientRect().top : window.innerHeight
    const bottomLimit = navTop > 0 && navTop < window.innerHeight ? navTop : window.innerHeight
    const rect = element.getBoundingClientRect()
    if (rect.bottom > bottomLimit - 8 || rect.top < topLimit) {
      window.scrollBy({ top: rect.bottom - bottomLimit + 8 })
    }
  })
  await assertFullyOnScreen(locator)
}

/** Put the call link just under the sticky header and grow the 375px frame until the pencil is fully on screen. */
async function frameCallAndPencil(page: Page, call: Locator, pencil: Locator) {
  await call.evaluate((element) => {
    const header = document.querySelector('#main-content > header')
    const headerHeight = header ? header.getBoundingClientRect().height : 0
    element.style.scrollMarginTop = `${headerHeight + 8}px`
    element.scrollIntoView({ block: 'start', inline: 'nearest' })
  })
  for (const height of [812, 1000, 1200, 1400, 2000, 2800]) {
    await page.setViewportSize({ width: PHONE.width, height })
    await call.evaluate((element) => element.scrollIntoView({ block: 'start', inline: 'nearest' }))
    const callFrame = await visibleFrame(call)
    const pencilFrame = await visibleFrame(pencil)
    const painted = (frame: { opacity: number; ancestorOpacity: number }) => frame.opacity * frame.ancestorOpacity
    if (callFrame.fully && pencilFrame.fully && painted(callFrame) >= 0.5 && painted(pencilFrame) >= 0.5) {
      return
    }
  }
  await assertFullyOnScreen(call)
  await assertFullyOnScreen(pencil)
}

/** WCAG relative luminance contrast of the element's text against its painted background. */
/** Contrast of the top border against the button's own background. A near-white outline reads as disabled. */
async function borderContrast(locator: Locator) {
  return locator.evaluate((element) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d')
    const paint = (value: string) => {
      if (!context) return { r: 0, g: 0, b: 0, a: 0 }
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = '#fff'
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
      const pixel = context.getImageData(0, 0, 1, 1).data
      return { r: pixel[0] ?? 0, g: pixel[1] ?? 0, b: pixel[2] ?? 0, a: (pixel[3] ?? 255) / 255 }
    }
    const channel = (value: number) => {
      const scaled = value / 255
      return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
    }
    const luminance = (color: { r: number; g: number; b: number }) =>
      0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
    const style = getComputedStyle(element)
    const border = paint(style.borderTopColor)
    const background = paint(style.backgroundColor)
    const painted = {
      r: border.r * border.a + background.r * (1 - border.a),
      g: border.g * border.a + background.g * (1 - border.a),
      b: border.b * border.a + background.b * (1 - border.a),
    }
    const light = Math.max(luminance(painted), luminance(background))
    const dark = Math.min(luminance(painted), luminance(background))
    return (light + 0.05) / (dark + 0.05)
  })
}

async function textContrast(locator: Locator) {
  return locator.evaluate((element) => {
    const canvas = document.createElement('canvas')
    canvas.width = 1
    canvas.height = 1
    const context = canvas.getContext('2d')
    const parse = (value: string) => {
      if (!context) return null
      context.clearRect(0, 0, 1, 1)
      context.fillStyle = '#000'
      context.fillStyle = value
      context.fillRect(0, 0, 1, 1)
      const pixel = context.getImageData(0, 0, 1, 1).data
      const transparent = value === 'transparent' || value === 'rgba(0, 0, 0, 0)'
      if (transparent) return { r: 0, g: 0, b: 0, a: 0 }
      return { r: pixel[0] ?? 0, g: pixel[1] ?? 0, b: pixel[2] ?? 0, a: (pixel[3] ?? 255) / 255 }
    }
    const channel = (value: number) => {
      const scaled = value / 255
      return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4
    }
    const luminance = (color: { r: number; g: number; b: number }) =>
      0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b)
    const over = (
      front: { r: number; g: number; b: number; a: number },
      back: { r: number; g: number; b: number },
    ) => ({
      r: front.r * front.a + back.r * (1 - front.a),
      g: front.g * front.a + back.g * (1 - front.a),
      b: front.b * front.a + back.b * (1 - front.a),
    })

    let node: Element | null = element
    const layers: { r: number; g: number; b: number; a: number }[] = []
    const own = getComputedStyle(element)
    const ownColor = parse(own.color)
    const opacity = Number(own.opacity)
    if (!ownColor) return 1
    layers.push({ ...ownColor, a: ownColor.a * (Number.isFinite(opacity) ? opacity : 1) })
    while (node) {
      const background = parse(getComputedStyle(node).backgroundColor)
      if (background && background.a > 0) layers.push(background)
      if (background && background.a >= 1) break
      node = node.parentElement
    }
    let painted = { r: 255, g: 255, b: 255 }
    for (let index = layers.length - 1; index >= 1; index -= 1) {
      painted = over(layers[index]!, painted)
    }
    const text = over(layers[0]!, painted)
    const light = Math.max(luminance(text), luminance(painted))
    const dark = Math.min(luminance(text), luminance(painted))
    return (light + 0.05) / (dark + 0.05)
  })
}

/** AUT-1108 fixtures: enough of each surface for its controls to render at phone width. */
const WIDGETS = [
  { id: 'w1', name: 'Werkstattaufträge', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'list', createdAt: '2026-11-01T00:00:00.000Z' },
  { id: 'w2', name: 'Werkstattaufträge gesamt', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'metric', metricCalculation: 'count', createdAt: '2026-11-01T00:00:00.000Z' },
  { id: 'w3', name: 'Werkstattaufträge nach Status', sourceKey: 'workshop-orders', sourceLabel: 'Werkstattaufträge', href: '/workshop/orders', displayType: 'donut', groupByField: 'status', createdAt: '2026-11-01T00:00:00.000Z' },
]

const MOCK_TRANSFER = {
  id: 'st-1108',
  transferNumber: 'UM-2026-0044',
  fromSiteId: 's1',
  fromSiteName: 'Zentrale',
  toSiteId: 's2',
  toSiteName: 'Filiale',
  status: 'REQUESTED',
  version: 1,
  requestedByUserId: 'u1',
  requestedByMe: false,
  approvedByUserId: null,
  shippedByUserId: null,
  receivedByUserId: null,
  rejectReason: null,
  cancelReason: null,
  returnReason: null,
  createdAt: '2026-11-20T09:00:00.000Z',
  updatedAt: '2026-11-20T09:00:00.000Z',
  lines: [],
}

const MOCK_VEHICLE_ID = 'veh-1108'

/** Öffnungszeiten, Arbeit, Fahrzeugdaten, Benachrichtigungen, Sprachübersetzung, Datenimport and Finanzen each need their own endpoint. */
async function mockSettingsApis(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
    route.fulfill(json({ timezone: 'Europe/Vienna', slotMinutes: 30, holidayCountryIso: 'AT', holidaySubdivisionCode: 'Wien', openingHours: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, isClosed: weekday === 7, openTime: '08:00', closeTime: '17:00' })) })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: [] })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/labor/categories'), (route) =>
    route.fulfill(
      json({
        data: [
          {
            id: 'cat-1',
            name: 'Mechanik',
            is_active: true,
            default_hourly_rate: 145,
            children: [{ id: 'cat-2', name: 'Zylinderkopf', is_active: true, default_hourly_rate: null, children: [] }],
          },
        ],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/settings/catalog-providers'), (route) =>
    route.fulfill(
      json({
        id: 's1',
        awMinutes: 6,
        hasIdentityCredential: false,
        hasPartsAftermarketCredential: false,
        hasLaborAftermarketCredential: false,
        updatedAt: '2026-11-01T00:00:00.000Z',
        oemConcerns: [{ code: 'BMW', hasPartsCredential: true, hasLaborCredential: false, memberMakes: [{ id: 1, name: 'BMW' }] }],
      }),
    ),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/brands'), (route) =>
    route.fulfill(json({ data: [{ id: 1, name: 'BMW', isVehicleMake: true, isPartManufacturer: false }], meta: { total: 1, page: 1, limit: 20, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/preferences'), (route) => route.fulfill(json({ enabledEvents: [], quietStartMin: 1260, quietEndMin: 420 })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/v1/me/push/devices'), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/voice-translation/settings'), (route) => route.fulfill(json({ enabled: false, targetLanguage: 'pl' })))
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/sources'), (route) =>
    route.fulfill(json({ data: [{ id: 'src1', key: 'incadea', label: 'Incadea', is_default: false, created_at: '2026-11-01T00:00:00.000Z', updated_at: '2026-11-01T00:00:00.000Z' }] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/imports/entity-types'), (route) =>
    route.fulfill(json({ data: [{ entity_type: 'CUSTOMER', wizard: true, required_fields: ['external_id'] }] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
    route.fulfill(
      json({
        id: 'fs1',
        fiscal_year_start_month: 1,
        lock_date: null,
        next_invoice_number: 1,
        invoice_prefix: 'RE',
        next_sales_order_number: 1,
        sales_order_prefix: 'KA',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WA',
        next_vehicle_purchase_number: 1,
        vehicle_purchase_prefix: 'EK',
        next_vehicle_sale_number: 1,
        vehicle_sale_prefix: 'VK',
        bank_reconciliation_enabled: false,
      }),
    ),
  )
}

async function mockVehicle(page: Page) {
  const vehicle = {
    ...createMockVehicleListItem({ id: MOCK_VEHICLE_ID, year: 2005, make: 'BMW', model: '320d', plate: 'W-1108QA' }),
    sales_orders: [],
    workshop_orders: [],
    invoices: [],
    customer: createMockCustomer({ id: 'cust-1108', first_name: 'Jane', last_name: 'Doe' }),
  }
  const party = {
    id: 'p1',
    vehicle_id: MOCK_VEHICLE_ID,
    customer_id: 'cust-1108',
    role: 'OWNER',
    valid_from: '2024-01-01',
    valid_to: null,
    source: 'MANUAL',
    notes: null,
    is_active: true,
    customer: { id: 'cust-1108', type: 'PRIVATE', company_name: null, first_name: 'Jane', last_name: 'Doe' },
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${MOCK_VEHICLE_ID}`), (route) => route.fulfill(json(vehicle)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${MOCK_VEHICLE_ID}/parties`), (route) => route.fulfill(json({ data: [party], suggested_bill_to: null })))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${MOCK_VEHICLE_ID}/inspection-records`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${MOCK_VEHICLE_ID}/pickerl-open-order`), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) => route.fulfill(json({ data: [{ id: 'conn-1' }] })))
}

async function mockWorkshopOrderDetail(page: Page) {
  const base = createMockWorkshopOrder()
  const order = createMockWorkshopOrder({
    id: 'w-detail',
    tasks: [
      {
        ...base.tasks[0],
        lineItems: [
          ...base.tasks[0].lineItems,
          { id: 'line-labor', type: 'LABOR', itemNo: 'ENG-001', description: 'Ölwechsel', qty: 1, unitPrice: 95, standardAw: 0.5, actualHours: null } as (typeof base.tasks)[number]['lineItems'][number],
        ],
      },
    ],
    order_number: 'WO-2026-0044',
    notes: 'Ölstand prüfen',
    reported_issue: 'Ölstand niedrig',
    customer: {
      id: 'cust-1',
      type: 'PRIVATE',
      first_name: 'Pilot',
      last_name: 'Customer',
      company_name: null,
      email: 'pilot.customer@example.com',
      phone: '+43 1 234567',
    },
  })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/estimates`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/communications`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${order.id}/mechanic-findings`), (route) =>
    route.fulfill(json([])),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/by-vehicle/${order.vehicle.id}`), (route) =>
    route.fulfill(json({ data: [] })),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/me/sites'), (route) =>
    route.fulfill(json([{ id: 'e2e-site-id', name: 'Wien', code: 'WIE' }])),
  )
  return order
}

async function mockDashboardWidgets(page: Page) {
  await page.route(AutoCorePage.apiRouteMatcher('/api/dashboard-widgets'), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: WIDGETS }) }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill(json(createMockListResponse([{ id: 'o1', order_number: 'WO-2026-0044', status: 'IN_PROGRESS', customer: { last_name: 'Muster' } }], 3))),
  )
}

test.describe('Mobile 44px targets outside primitives (AUT-1064)', () => {
  test('WHEN any page renders at 375px THEN the sidebar toggle hit area is at least 44×44', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate('/dashboard')
    const toggle = page.locator('#main-content').getByRole('button', { name: deCommon.sidebar.toggle })
    await expect(toggle).toBeVisible()
    const phone = await box(toggle)
    expect(phone.width, 'sidebar toggle width at 375px').toBeGreaterThanOrEqual(44)
    expect(phone.height, 'sidebar toggle height at 375px').toBeGreaterThanOrEqual(44)
    await shot(page, testInfo, 'sidebar-toggle-de-375')

    await page.setViewportSize(DESKTOP)
    await expect(toggle).toBeVisible()
    const desktop = await box(toggle)
    expect(Math.round(desktop.width), 'sidebar toggle width at 1280px').toBe(28)
    expect(Math.round(desktop.height), 'sidebar toggle height at 1280px').toBe(28)
    await shot(page, testInfo, 'sidebar-toggle-de-1280')
  })

  test('WHEN /inventory renders at 375px THEN each row checkbox hit area is at least 44×44', async ({ page }, testInfo) => {
    await mockCursorList(page, {
      path: '/api/inventory',
      rows: [createMockInventoryItem({ id: 'i1', sku: 'SKU-1', name: 'Ölfilter' })],
    })
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))

    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate('/inventory')
    const checkboxes = page.getByRole('checkbox', { name: deCommon.dataTable.selectRow })
    await expect(checkboxes.first()).toBeVisible()
    const count = await checkboxes.count()
    expect(count).toBeGreaterThan(0)
    for (let index = 0; index < count; index += 1) {
      const checkbox = checkboxes.nth(index)
      const hit = checkbox.locator('xpath=ancestor::label[1]')
      const target = (await hit.count()) > 0 ? hit : checkbox
      const phone = await box(target)
      expect(phone.width, `row checkbox hit width at 375px`).toBeGreaterThanOrEqual(44)
      expect(phone.height, `row checkbox hit height at 375px`).toBeGreaterThanOrEqual(44)
      const visual = await box(checkbox)
      expect(Math.round(visual.width), 'visual checkbox stays 16px').toBeLessThanOrEqual(16)
      expect(Math.round(visual.height), 'visual checkbox stays 16px').toBeLessThanOrEqual(16)
    }
    await shot(page, testInfo, 'inventory-row-checkbox-de-375')

    await page.setViewportSize(DESKTOP)
    await expect(page.getByRole('table')).toBeVisible()
    const desktopBoxes = page.getByRole('checkbox', { name: deCommon.dataTable.selectRow })
    await expect(desktopBoxes.first()).toBeVisible()
    const desktop = await box(desktopBoxes.first())
    expect(Math.round(desktop.width), 'desktop checkbox width').toBe(16)
    expect(Math.round(desktop.height), 'desktop checkbox height').toBe(16)
    await shot(page, testInfo, 'inventory-row-checkbox-de-1280')
  })

  test('WHEN the dashboard renders at 375px THEN each link target is at least 44px high', async ({ page }, testInfo) => {
    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate('/dashboard')
    const root = page.locator('div.space-y-8').filter({ has: page.getByRole('heading', { name: deCommon.dashboard.title }) })
    const report = root.getByRole('link', { name: deWorkshop.kpi.reportLink })
    await expect(report).toBeVisible()
    const links = root.getByRole('link')
    const count = await links.count()
    expect(count).toBeGreaterThan(0)
    for (let index = 0; index < count; index += 1) {
      const link = links.nth(index)
      const phone = await box(link)
      const label = (await link.innerText()).trim()
      expect(phone.height, `dashboard link "${label}" height at 375px`).toBeGreaterThanOrEqual(44)
    }
    await shot(page, testInfo, 'dashboard-links-de-375')

    await page.setViewportSize(DESKTOP)
    await expect(report).toBeVisible()
    const desktopReport = await box(report)
    expect(desktopReport.height, 'KPI link stays a text link on desktop').toBeLessThan(44)
    const openCustomers = root.getByRole('link', { name: deCommon.onboarding.steps.customers.action })
    await expect(openCustomers).toBeVisible()
    const desktopOpen = await box(openCustomers)
    expect(Math.round(desktopOpen.height), 'onboarding link desktop height').toBe(32)
    await shot(page, testInfo, 'dashboard-links-de-1280')
  })

  test('WHEN a workshop-order list renders at 375px THEN list buttons are at least 44px', async ({ page }, testInfo) => {
    await mockCursorList(page, {
      path: '/api/workshop/orders',
      rows: [
        createMockWorkshopOrder({
          id: 'w1',
          order_number: 'WO-2026-0001',
          customer: {
            id: 'cust-1',
            type: 'PRIVATE',
            first_name: 'Pilot',
            last_name: 'Customer',
            company_name: null,
            email: 'pilot.customer@example.com',
            phone: null,
          },
        }),
      ],
    })
    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate('/workshop/orders')
    const pick = page.locator('#main-content').getByRole('link', { name: deWorkshop.orders.list.partsPickQueue })
    const create = page.getByRole('button', { name: deWorkshop.orders.list.newOrder, exact: true })
    await expect(pick).toBeVisible()
    await expect(create).toBeVisible()
    for (const button of [pick, create]) {
      const phone = await box(button)
      expect(phone.height, 'workshop list button height at 375px').toBeGreaterThanOrEqual(44)
    }
    await shot(page, testInfo, 'workshop-order-list-buttons-de-375')

    await page.setViewportSize(DESKTOP)
    const desktop = await box(create)
    expect(Math.round(desktop.height), 'workshop list button desktop height').toBe(36)
    await shot(page, testInfo, 'workshop-order-list-buttons-de-1280')
  })

  test.describe('workshop order detail on a coarse pointer', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: PHONE })

  test('WHEN a workshop-order detail renders at 375px THEN tabs, call customer and edit pencils are at least 44×44', async ({ page }, testInfo) => {
    const order = await mockWorkshopOrderDetail(page)

    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate(`/workshop/orders/${order.id}`)
    const tabs = page.getByRole('navigation', { name: deWorkshop.orderDetail.tabsNavAria }).getByRole('link')
    await expect(tabs).toHaveCount(2)
    for (let index = 0; index < 2; index += 1) {
      const phone = await box(tabs.nth(index))
      expect(phone.width, 'workshop tab width at 375px').toBeGreaterThanOrEqual(44)
      expect(phone.height, 'workshop tab height at 375px').toBeGreaterThanOrEqual(44)
    }
    const call = page.getByRole('link', { name: deWorkshop.orderHeader.callCustomer })
    await expect(call).toBeVisible()
    const callBox = await box(call)
    expect(callBox.width, 'call customer width at 375px').toBeGreaterThanOrEqual(44)
    expect(callBox.height, 'call customer height at 375px').toBeGreaterThanOrEqual(44)

    const issue = page.getByRole('button', { name: 'Ölstand niedrig', exact: true })
    const pencil = issue.locator('svg.lucide-pencil')
    await expect(pencil).toBeVisible()
    const pencilButton = issue
    const pencilHit = await box(pencilButton)
    expect(pencilHit.width, 'edit pencil hit width at 375px').toBeGreaterThanOrEqual(44)
    expect(pencilHit.height, 'edit pencil hit height at 375px').toBeGreaterThanOrEqual(44)
    const pencilIcon = await box(pencil)
    expect(pencilIcon.width, 'visual pencil stays small').toBeLessThanOrEqual(16)
    await expect(page.getByText('Reifensätze werden geladen…')).toHaveCount(0)
    // The sticky top bar covers the very top, so bring the tabs to the middle of the screen.
    await tabs.first().evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await assertFullyOnScreen(tabs.first())
    await shot(page, testInfo, 'workshop-order-detail-tabs-de-375')
    await frameCallAndPencil(page, call, pencil)
    await assertFullyOnScreen(call)
    await assertFullyOnScreen(pencil)
    await shot(page, testInfo, 'workshop-order-detail-call-pencil-de-375')

    await page.setViewportSize(DESKTOP)
    const desktopTab = await box(tabs.first())
    expect(desktopTab.height, 'workshop tab desktop height').toBeLessThan(44)
    const desktopCall = await box(call)
    // AUT-1262: the rule follows the coarse pointer, so a touch device keeps 44px at any width; mouse density is asserted in the non-touch tests.
    expect(Math.round(desktopCall.height), 'call customer height on a coarse pointer at desktop width').toBeGreaterThanOrEqual(44)
    await call.scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'workshop-order-detail-targets-de-1280')
  })
  })

  test('WHEN finance settings tabs render at 375px THEN each tab hit area is at least 44×44', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
      route.fulfill(
        json({
          id: 'fs1',
          fiscal_year_start_month: 1,
          lock_date: null,
          next_invoice_number: 1,
          invoice_prefix: 'RE',
          next_sales_order_number: 1,
          sales_order_prefix: 'KA',
          next_workshop_order_number: 1,
          workshop_order_prefix: 'WA',
          next_vehicle_purchase_number: 1,
          vehicle_purchase_prefix: 'EK',
          next_vehicle_sale_number: 1,
          vehicle_sale_prefix: 'VK',
          bank_reconciliation_enabled: false,
        }),
      ),
    )
    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate('/settings/finance')
    const fiscal = page.getByRole('tab', { name: deSettings.finance.subTabs.fiscal })
    const accounting = page.getByRole('tab', { name: deSettings.finance.subTabs.accountingExport })
    await expect(fiscal).toBeVisible()
    await expect(accounting).toBeVisible()
    for (const tab of [fiscal, accounting]) {
      const phone = await box(tab)
      expect(phone.width, 'finance tab width at 375px').toBeGreaterThanOrEqual(44)
      expect(phone.height, 'finance tab height at 375px').toBeGreaterThanOrEqual(44)
    }
    await shot(page, testInfo, 'finance-settings-tabs-de-375')

    await page.setViewportSize(DESKTOP)
    const desktop = await box(fiscal)
    expect(desktop.height, 'finance tab desktop height').toBeLessThan(36)
    await shot(page, testInfo, 'finance-settings-tabs-de-1280')
  })

  test('WHEN pagination is enabled THEN its contrast is at least 4.5:1 and differs from disabled', async ({ page }, testInfo) => {
    const row = {
      id: 'cust-1',
      type: 'PRIVATE',
      first_name: 'Pilot',
      last_name: 'Customer',
      company_name: null,
      email: 'pilot.customer@example.com',
      phone: null,
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => {
      if (route.request().method() !== 'GET') return route.fallback()
      return route.fulfill(json(createMockListResponse([row], 25)))
    })

    await page.setViewportSize(PHONE)
    await new AutoCorePage(page, '').navigate('/customers?sortField=phone')
    const next = page.getByRole('button', { name: deCommon.dataTable.next, exact: true })
    const previous = page.getByRole('button', { name: deCommon.dataTable.previous, exact: true })
    await expect(next).toBeVisible()
    await expect(next).toBeEnabled()
    await expect(previous).toBeDisabled()
    const enabledContrast = await textContrast(next)
    const disabledContrast = await textContrast(previous)
    const enabledBorder = await borderContrast(next)
    expect(enabledContrast, 'enabled pagination text contrast').toBeGreaterThanOrEqual(4.5)
    expect(enabledBorder, 'enabled pagination border contrast').toBeGreaterThanOrEqual(3)
    expect(enabledContrast, 'enabled pagination differs from disabled').not.toBeCloseTo(disabledContrast, 1)
    const phone = await box(next)
    expect(phone.height, 'pagination height at 375px').toBeGreaterThanOrEqual(44)
    await shot(page, testInfo, 'pagination-enabled-de-375')

    await page.setViewportSize(DESKTOP)
    await expect(next).toBeEnabled()
    const desktop = await box(next)
    expect(Math.round(desktop.height), 'pagination desktop height').toBe(32)
    await shot(page, testInfo, 'pagination-enabled-de-1280')
  })
})

/** AUT-1108: the touch targets AUT-1064 and AUT-1058 left under 44px — nav drawer, dashboard toggles, checkboxes, transfer rows, settings, Pickerl actions. */
test.describe('Remaining mobile touch targets (AUT-1108)', () => {
  const WIDTHS = PHONE_WIDTHS

  /** A 16px checkbox is only a touch target through the `size-11` label the app wraps it in (AUT-1064 convention). */
  async function hitArea(control: Locator) {
    const wrapper = control.locator('xpath=ancestor::label[1]')
    return (await wrapper.count()) > 0 ? wrapper : control
  }

  async function openNavDrawer(page: Page, width: number) {
    await page.setViewportSize({ width, height: 812 })
    await new AutoCorePage(page, '').navigate('/dashboard')
    await page.locator('#main-content').getByRole('button', { name: deCommon.sidebar.toggle }).click()
    await expect(page.locator('[data-sidebar="menu-button"]').first()).toBeVisible()
  }

  test('WHEN the nav drawer is opened at 375 and 390 THEN every menu row and group header is at least 44 px high', async ({ page }, testInfo) => {
    for (const width of WIDTHS) {
      await openNavDrawer(page, width)
      const rows = page.locator('[data-sidebar="menu-button"]:visible')
      const count = await rows.count()
      expect(count, `nav drawer rows at ${width}px`).toBeGreaterThan(5)
      for (let index = 0; index < count; index += 1) {
        const row = rows.nth(index)
        const height = (await box(row)).height
        expect(height, `nav drawer row "${(await row.innerText()).trim().slice(0, 24)}" at ${width}px`).toBeGreaterThanOrEqual(44)
      }
      const headers = page.locator('button[class*="group/label"]:visible')
      const headerCount = await headers.count()
      expect(headerCount, `nav drawer group headers at ${width}px`).toBeGreaterThan(0)
      for (let index = 0; index < headerCount; index += 1) {
        const header = headers.nth(index)
        expect((await box(header)).height, `group header "${(await header.innerText()).trim()}" at ${width}px`).toBeGreaterThanOrEqual(44)
      }
      await expectNoPageScroll(page)
      await shot(page, testInfo, `nav-drawer-rows-de-${width}`)
    }

    await page.setViewportSize(DESKTOP)
    // The sidebar header row is taller by design, so the density check uses a navigation row.
    const navRow = page.locator('[data-sidebar="menu-button"]').filter({ hasText: 'Dashboard' }).first()
    await expect(navRow).toBeVisible()
    const desktopRow = await box(navRow)
    expect(Math.round(desktopRow.height), 'nav drawer row keeps desktop density').toBe(32)
    await shot(page, testInfo, 'nav-drawer-rows-de-1280')
  })

  test('WHEN the dashboard chart toggles are measured at 375 and 390 THEN each toggle is at least 44 px high', async ({ page }, testInfo) => {
    await mockDashboardWidgets(page)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, '').navigate('/dashboard')
      const grid = page.locator('.dashboard-widgets-grid')
      const toggles = grid.locator('button', { hasText: /.+/ })
      const count = await toggles.count()
      expect(count, `dashboard toggles at ${width}px`).toBeGreaterThan(0)
      for (let index = 0; index < count; index += 1) {
        const toggle = toggles.nth(index)
        const label = (await toggle.innerText()).trim()
        expect((await box(toggle)).height, `dashboard toggle "${label}" at ${width}px`).toBeGreaterThanOrEqual(44)
      }
      for (const widget of WIDGETS) {
        const titleButton = grid.getByRole('button', { name: widget.name, exact: true })
        await expect(titleButton, `dashboard title button "${widget.name}" at ${width}px`).toBeVisible()
        expect((await box(titleButton)).height, `dashboard title button "${widget.name}" height at ${width}px`).toBeGreaterThanOrEqual(44)
      }
      const donutTitle = grid.getByRole('button', { name: 'Werkstattaufträge nach Status', exact: true })
      await scrollFullyAboveNav(donutTitle)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `dashboard-chart-toggles-de-${width}`)
    }
  })

  test('WHEN WO-detail task checkboxes are measured at 375 and 390 THEN each hit area is at least 44×44', async ({ page }, testInfo) => {
    const order = createMockWorkshopOrder({ id: 'w-detail', order_number: 'WO-2026-0044' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/w-detail'), (route) => route.fulfill(json(order)))
    for (const suffix of ['estimates', 'communications', 'mechanic-findings', 'measurements', 'line-items', 'tasks', 'documents', 'time-entries']) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/w-detail/${suffix}`), (route) => route.fulfill(json({ data: [] })))
    }
    // Answers the status update with the order, so the confirmed tap ends without an error toast.
    await page.route(/\/api\/workshop\/orders\/w-detail\/tasks\/[^/?]+(\?.*)?$/, (route) =>
      route.fulfill(json(route.request().method() === 'GET' ? { data: [] } : order)),
    )

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, '').navigate('/workshop/orders/w-detail')
      const checkbox = page.getByRole('checkbox', { name: deWorkshop.taskList.markComplete.replace('{{title}}', 'General Inspection') })
      await expect(checkbox).toBeVisible()
      const wrapper = await hitArea(checkbox)
      const hit = await box(wrapper)
      expect(hit.width, `task checkbox hit width at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(hit.height, `task checkbox hit height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(Math.round((await box(checkbox)).width), 'visual task checkbox stays 16px').toBeLessThanOrEqual(16)
      // The tap that counts is the one on the padding, not the one on the 16 px box: it has to reach the checkbox.
      const toggled = page.waitForRequest(
        (request) => request.method() === 'PATCH' && request.url().includes('/api/workshop/orders/w-detail/tasks/'),
      )
      await wrapper.click({ position: { x: 3, y: 3 } })
      // The mocked order has a single task, so the tap completes the order and asks first (AUT-2026).
      await page.getByRole('alertdialog').getByRole('button', { name: deWorkshop.orderDetail.finishOrder.confirm }).click()
      await expect(toggled).resolves.toBeTruthy()
      await shot(page, testInfo, `wo-task-checkbox-de-${width}`)
    }
  })

  test('WHEN Umlagerungen row links are measured at 375 and 390 THEN each hit area is at least 44 px high', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/stock-transfers'), (route) => route.fulfill(json([MOCK_TRANSFER])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, '').navigate('/stock-transfers')
      const link = page.getByRole('link', { name: 'UM-2026-0044' })
      await expect(link).toBeVisible()
      expect((await box(link)).height, `Umlagerungen row link at ${width}px`).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `umlagerungen-row-link-de-${width}`)
    }
  })

  test('WHEN the settings checkboxes and radios are measured at 375 and 390 THEN each hit area is at least 44×44', async ({ page }, testInfo) => {
    await mockSettingsApis(page)

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })

      await new AutoCorePage(page, '').navigate('/settings/hours')
      await expect(page.getByText('workshopHours.weekdays')).toHaveCount(0)
      await expect(page.getByText(deSettings.workshopHours.weekdays['1'], { exact: true })).toBeVisible()
      await expect(page.getByText(deSettings.workshopHours.weekdays['7'], { exact: true })).toBeVisible()
      const weekday = page.locator('#weekday-closed-1')
      await expect(weekday).toBeVisible()
      const weekdayWrapper = await hitArea(weekday)
      const weekdayHit = await box(weekdayWrapper)
      expect(weekdayHit.height, `Öffnungszeiten weekday hit height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(weekdayHit.width, `Öffnungszeiten weekday hit width at ${width}px`).toBeGreaterThanOrEqual(44)
      await weekdayWrapper.click({ position: { x: 3, y: 3 } })
      await expect(weekday).toHaveAttribute('data-state', 'checked')
      await shot(page, testInfo, `settings-hours-checkbox-de-${width}`)

      await new AutoCorePage(page, '').navigate('/settings/notifications')
      const event = page.locator('[id^="push-event-"]').first()
      await expect(event).toBeVisible()
      await expect(event).toBeEnabled()
      const eventHit = await box(await hitArea(event))
      expect(eventHit.height, `Benachrichtigungen checkbox hit height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(eventHit.width, `Benachrichtigungen checkbox hit width at ${width}px`).toBeGreaterThanOrEqual(44)
      await shot(page, testInfo, `settings-notifications-checkbox-de-${width}`)

      await new AutoCorePage(page, '').navigate('/settings/voice-translation')
      const showCredentialLabel = deSettings.voiceTranslation.showCredential
      const voiceLabel = page.locator('label').filter({ hasText: showCredentialLabel })
      await expect(voiceLabel).toBeVisible()
      const voice = voiceLabel.locator('input[type=checkbox]')
      await expect(voice).toBeVisible()
      const wrapper = await hitArea(voice)
      const voiceHit = await box(wrapper)
      expect(voiceHit.height, `Sprachübersetzung checkbox hit height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(voiceHit.width, `Sprachübersetzung checkbox hit width at ${width}px`).toBeGreaterThanOrEqual(44)
      await scrollFullyAboveNav(voiceLabel)
      await expect(page.getByText(showCredentialLabel, { exact: true })).toBeVisible()
      await shot(page, testInfo, `settings-voice-translation-checkbox-de-${width}`)
    }
  })

  test('WHEN the Arbeit collapse and Fahrzeugdaten entfernen chips are measured at 375 and 390 THEN each hit area is at least 44×44', async ({ page }, testInfo) => {
    await mockSettingsApis(page)

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })

      await new AutoCorePage(page, '').navigate('/settings/labor')
      const collapseLabel = new RegExp(`${deSettings.labor.categories.tree.expand}|${deSettings.labor.categories.tree.collapse}`)
      const collapse = page.getByRole('button', { name: collapseLabel }).first()
      await expect(collapse).toBeVisible()
      const collapseHit = await box(collapse)
      expect(collapseHit.height, `Arbeit collapse height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(collapseHit.width, `Arbeit collapse width at ${width}px`).toBeGreaterThanOrEqual(44)
      await shot(page, testInfo, `settings-labor-collapse-de-${width}`)

      await new AutoCorePage(page, '').navigate('/settings/vehicle-data')
      const chip = page.getByRole('button', { name: /entfernen/ }).first()
      await expect(chip).toBeVisible()
      const chipHit = await box(chip)
      expect(chipHit.height, `Fahrzeugdaten entfernen chip height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(chipHit.width, `Fahrzeugdaten entfernen chip width at ${width}px`).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `settings-vehicle-data-chip-de-${width}`)
    }

    await page.setViewportSize(DESKTOP)
    const desktopChip = await box(page.getByRole('button', { name: /entfernen/ }).first())
    expect(desktopChip.height, 'chip keeps desktop density').toBeLessThan(44)
    await shot(page, testInfo, 'settings-vehicle-data-chip-de-1280')
  })

  test('WHEN the Datenimport controls are measured at 375 and 390 THEN each hit area is at least 44×44', async ({ page }, testInfo) => {
    await mockSettingsApis(page)

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, '').navigate('/settings/data-import')
      await page.getByRole('button', { name: deSettings.dataImport.source.manageSources }).click()
      const checkbox = page.getByRole('checkbox').first()
      await expect(checkbox).toBeVisible()
      const hit = await box(await hitArea(checkbox))
      expect(hit.height, `Datenimport checkbox hit height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(hit.width, `Datenimport checkbox hit width at ${width}px`).toBeGreaterThanOrEqual(44)
      await shot(page, testInfo, `settings-data-import-checkbox-de-${width}`)
    }
  })

  test('WHEN the vehicle sale page is measured at 375 and 390 THEN the Nova radios are at least 44 px', async ({ page }, testInfo) => {
    await mockNovaSaleVehicle(page)

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await page.goto(novaSaleUrl)

      const radio = page.locator('input[type=radio]').first()
      await expect(radio).toBeVisible()
      const radioHit = await box(await hitArea(radio))
      expect(radioHit.height, `sale radio hit height at ${width}px`).toBeGreaterThanOrEqual(44)
      expect(radioHit.width, `sale radio hit width at ${width}px`).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `sale-nova-radio-de-${width}`)
    }
  })

  test('WHEN a vehicle detail is measured at 375 and 390 THEN the customer links are at least 44 px', async ({ page }, testInfo) => {
    await mockVehicle(page)

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await page.goto(`/vehicles/${MOCK_VEHICLE_ID}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

      const customerLink = page.getByRole('link', { name: 'Jane Doe' }).first()
      await expect(customerLink).toBeVisible()
      expect((await box(customerLink)).height, `vehicle customer link at ${width}px`).toBeGreaterThanOrEqual(44)
      await expectNoPageScroll(page)
      await shot(page, testInfo, `vehicle-detail-customer-link-de-${width}`)
    }
  })

  test('WHEN Pickerl fällig row actions are shown at 375 and 390 THEN each button is 44 px high and neighbours keep a clear gap', async ({ page }, testInfo) => {
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles/pickerl-due'), (route) =>
      route.fulfill(
        json(
          createMockListResponse([
            {
              id: 'v1',
              make: 'VW',
              model: 'Golf',
              plate: 'W-MOCK-1',
              customer: { first_name: 'A', last_name: 'B', type: 'PRIVATE' },
              pickerl_due: { status: 'UNKNOWN', due_month: null, last_inspected_on: null, rule_id: 'm1-legacy-pre-2027', warnings: [] },
            },
          ], 1),
        ),
      ),
    )

    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 812 })
      await new AutoCorePage(page, '').navigate('/vehicles/pickerl-due')
      // AUT-3660: one visible button per card plus the "..." menu.
      const card = page.getByRole('listitem').filter({ hasText: 'W-MOCK-1' })
      const actions = card.locator('button')
      await expect(actions).toHaveCount(2)
      const count = await actions.count()
      for (let index = 0; index < count; index += 1) {
        const action = actions.nth(index)
        const measured = await box(action)
        expect(measured.height, `Pickerl action "${(await action.getAttribute('aria-label')) ?? (await action.innerText()).trim()}" at ${width}px`).toBeGreaterThanOrEqual(44)
      }
      // Measured in one pass: scrolling a lower button into view must not shift the boxes taken before it.
      const boxes = await actions.evaluateAll((nodes) =>
        nodes.map((node) => {
          const { x, y, width: w, height } = node.getBoundingClientRect()
          return { x, y, width: w, height }
        }),
      )
      for (let index = 1; index < boxes.length; index += 1) {
        const previous = boxes[index - 1]
        const current = boxes[index]
        const previousBottom = previous.y + previous.height
        const previousRight = previous.x + previous.width
        const gap = current.y >= previousBottom ? current.y - previousBottom : current.x - previousRight
        expect(gap, `Pickerl action gap between buttons ${index - 1} and ${index} at ${width}px`).toBeGreaterThanOrEqual(8)
      }
      await expectNoPageScroll(page)
      await shot(page, testInfo, `pickerl-row-actions-de-${width}`)
    }
  })
})

/** AUT-1263: dashboard wording uses the source name instead of "Positionen" and German "Werkstatt" instead of "Workshop". */
test.describe('Dashboard terminology (AUT-1263)', () => {
  test('WHEN the dashboard shows a count metric and the workshop KPI card THEN no "Positionen gesamt" or "Workshop" appears', async ({ page }, testInfo) => {
    await mockDashboardWidgets(page)
    await new AutoCorePage(page, '').navigate('/dashboard')
    await expect(page.getByRole('link', { name: deWorkshop.kpi.reportLink })).toBeVisible()
    const main = page.locator('main')
    await expect(main.getByText(/Positionen gesamt/i)).toHaveCount(0)
    await expect(main.getByText(/Workshop/)).toHaveCount(0)

    const kpiTitle = main.getByRole('heading', { name: deWorkshop.kpi.title })
    const neighbourTitle = main.locator('h2:has(a)').filter({ hasNotText: deWorkshop.kpi.title }).first()
    const style = (title: Locator) =>
      title.evaluate((element) => {
        const computed = getComputedStyle(element)
        return { fontSize: computed.fontSize, fontWeight: computed.fontWeight, color: computed.color }
      })
    await expect(neighbourTitle).toBeVisible()
    expect(await style(kpiTitle)).toEqual(await style(neighbourTitle))
    await kpiTitle.scrollIntoViewIfNeeded()
    await shot(page, testInfo, 'dashboard-kpi-title-style-de-1280')

    // AUT-2691: the card title already names the source, so the number carries no caption.
    const metric = main.getByRole('button', { name: /^\d+\+?$/ })
    await expect(metric).toBeVisible()
    await metric.scrollIntoViewIfNeeded()
    await expect(metric).toHaveAttribute('title', 'Liste öffnen')
    await shot(page, testInfo, 'dashboard-count-metric-label-de-1280')
  })
})

/** AUT-1262: the 44px rule follows the input type (`pointer: coarse`), not the width, so a touch tablet gets it too. */
test.describe('Tablet touch targets on the dashboard (AUT-1262)', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('WHEN the dashboard renders at 768x1024 with touch THEN every button and link in main is at least 44px', async ({ page }, testInfo) => {
    await mockDashboardWidgets(page)
    await new AutoCorePage(page, '').navigate('/dashboard')
    await expect(page.getByRole('link', { name: deWorkshop.kpi.reportLink })).toBeVisible()
    const targets = page.locator('main button:visible, main a:visible, main [role=link]:visible')
    const count = await targets.count()
    expect(count).toBeGreaterThan(0)
    for (let index = 0; index < count; index += 1) {
      const target = targets.nth(index)
      const measured = await box(target)
      const label = ((await target.getAttribute('aria-label')) ?? (await target.innerText())).trim().slice(0, 40)
      expect(measured.height, `dashboard target "${label}" height at 768px touch`).toBeGreaterThanOrEqual(44)
    }
    const remove = page.locator('.dashboard-widgets-grid').getByRole('button', { name: /entfernen|remove/i }).first()
    const removeBox = await box(remove)
    expect(removeBox.width, 'widget remove width at 768px touch').toBeGreaterThanOrEqual(44)
    expect(removeBox.height, 'widget remove height at 768px touch').toBeGreaterThanOrEqual(44)
    const toggle = page.locator('#main-content').getByRole('button', { name: deCommon.sidebar.toggle })
    const toggleBox = await box(toggle)
    expect(toggleBox.width, 'sidebar toggle width at 768px touch').toBeGreaterThanOrEqual(44)
    expect(toggleBox.height, 'sidebar toggle height at 768px touch').toBeGreaterThanOrEqual(44)
    const iconButtons = page.locator('main button:visible').filter({ has: page.locator('svg') }).filter({ hasNotText: /\S/ })
    const iconCount = await iconButtons.count()
    for (let index = 0; index < iconCount; index += 1) {
      const icon = iconButtons.nth(index)
      const label = ((await icon.getAttribute('aria-label')) ?? 'icon button').slice(0, 40)
      expect((await box(icon)).width, `icon button "${label}" width at 768px touch`).toBeGreaterThanOrEqual(44)
    }
    await page.evaluate(() => window.scrollTo(0, 0))
    await shot(page, testInfo, 'dashboard-touch-targets-de-768')
  })

  for (const viewport of [{ width: 768, height: 1024 }, { width: 1280, height: 800 }]) {
    test(`WHEN a workshop order detail renders at ${viewport.width}px with touch THEN inputs, selects and the sidebar rows are at least 44px`, async ({ page }, testInfo) => {
      await page.setViewportSize(viewport)
      const order = await mockWorkshopOrderDetail(page)
      await new AutoCorePage(page, '').navigate(`/workshop/orders/${order.id}`)
      await expect(page.getByRole('link', { name: deWorkshop.orderHeader.callCustomer })).toBeVisible()
      await page.getByRole('button', { expanded: false, name: /General Inspection/ }).first().click()
      const actualHours = page.getByLabel(deWorkshop.taskLineEditor.actualHoursAria)
      await expect(actualHours).toBeVisible()
      const actualBox = await box(actualHours)
      expect(actualBox.height, `Ist-Stunden height at ${viewport.width}px touch`).toBeGreaterThanOrEqual(44)
      expect(await actualHours.evaluate((element) => getComputedStyle(element).fontSize), 'Ist-Stunden font size on touch').toBe('16px')
      await shot(page, testInfo, `task-actual-hours-touch-de-${viewport.width}`)
      const fields = page.locator('main input:not([type=checkbox]):not([type=radio]):not([type=hidden]):visible, main [role=combobox]:visible, main [aria-haspopup]:visible')
      const count = await fields.count()
      expect(count, 'work order detail has fields').toBeGreaterThan(0)
      for (let index = 0; index < count; index += 1) {
        const field = fields.nth(index)
        const label = ((await field.getAttribute('aria-label')) ?? (await field.getAttribute('placeholder')) ?? 'field').slice(0, 40)
        expect((await box(field)).height, `field "${label}" height at ${viewport.width}px touch`).toBeGreaterThanOrEqual(44)
      }
      const rows = page.locator('[data-sidebar="menu-button"]:visible')
      const rowCount = await rows.count()
      for (let index = 0; index < rowCount; index += 1) {
        expect((await box(rows.nth(index))).height, `sidebar row ${index} at ${viewport.width}px touch`).toBeGreaterThanOrEqual(44)
      }
      await shot(page, testInfo, `workshop-order-detail-fields-touch-de-${viewport.width}`)
    })
  }
})

/** AUT-2341: the Checkbox primitive carries a 44x44 hit area on coarse pointers (tablet touch), without growing the visible box. */
/** The e2e bundle has no backend behind its proxy: calls the test does not mock answer 502. Those are page chrome, not the flow under test; every other console, page, request or API error still counts. */
function flowErrors(errors: string[]) {
  return errors.filter((entry) => !entry.startsWith('502: ') && !entry.includes('status of 502'))
}

async function openInventoryWithRow(page: Page) {
  await mockCursorList(page, {
    path: '/api/inventory',
    rows: [createMockInventoryItem({ id: 'i1', sku: 'SKU-1', name: 'Ölfilter' })],
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/inventory/locations'), (route) => route.fulfill(json([])))
  await new AutoCorePage(page, '').navigate('/inventory')
  const checkbox = page.getByRole('checkbox', { name: deCommon.dataTable.selectRow }).first()
  await expect(checkbox).toBeVisible()
  return checkbox
}

test.describe('Checkbox touch hit area on tablet (AUT-2341)', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true })

  test('WHEN /inventory row checkboxes are measured on a 768×1024 touch tablet THEN a 44×44 area around the 16px box hits the checkbox', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const checkbox = await openInventoryWithRow(page)
    expect(await page.evaluate(() => window.matchMedia('(pointer: coarse)').matches), 'coarse pointer').toBe(true)
    const visual = await box(checkbox)
    expect(Math.round(visual.width), 'visual checkbox stays 16px').toBeLessThanOrEqual(16)
    const reached = await checkbox.evaluate((element) => {
      const rect = element.getBoundingClientRect()
      const cx = rect.left + rect.width / 2
      const cy = rect.top + rect.height / 2
      const hits = (dx: number, dy: number) => {
        const target = document.elementFromPoint(cx + dx, cy + dy)
        return target === element || element.contains(target) || target?.closest('label')?.contains(element) === true
      }
      return { inside: hits(21, 21) && hits(21, -21) && hits(-21, 21) && hits(-21, -21), outside: hits(60, 0) }
    })
    expect(reached.inside, 'all four corners of the 44×44 area reach the checkbox').toBe(true)
    expect(reached.outside, 'far away does not').toBe(false)
    await shot(page, testInfo, 'inventory-row-checkbox-de-768-touch')
    expect(flowErrors(errors)).toEqual([])
  })

  test('WHEN the WO-detail task checkbox is tapped at the edge of its area on a 768×1024 touch tablet THEN the task toggles', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
      const order = createMockWorkshopOrder({ id: 'w-detail', order_number: 'WO-2026-0044' })
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders/w-detail'), (route) => route.fulfill(json(order)))
    for (const suffix of ['estimates', 'communications', 'mechanic-findings', 'measurements', 'line-items', 'tasks', 'documents', 'time-entries']) {
      await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/w-detail/${suffix}`), (route) => route.fulfill(json({ data: [] })))
    }
    await new AutoCorePage(page, '').navigate('/workshop/orders/w-detail')
    const checkbox = page.getByRole('checkbox', { name: deWorkshop.taskList.markComplete.replace('{{title}}', 'General Inspection') })
    await expect(checkbox).toBeVisible()
    const hit = await checkbox.evaluate((element) => {
      const after = getComputedStyle(element, '::after')
      return { width: parseFloat(after.width), height: parseFloat(after.height), position: after.position }
    })
    expect(hit.position).toBe('absolute')
    expect(hit.width, 'task checkbox hit width at 768px').toBeGreaterThanOrEqual(44)
    expect(hit.height, 'task checkbox hit height at 768px').toBeGreaterThanOrEqual(44)
    const visual = await box(checkbox)
    expect(Math.round(visual.width), 'visual task checkbox stays 16px').toBeLessThanOrEqual(16)
    // A real tap 18px off the centre of the 16px box, i.e. on the extra area only.
    await page.touchscreen.tap(visual.x + visual.width / 2 - 18, visual.y + visual.height / 2 - 18)
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await shot(page, testInfo, 'wo-task-checkbox-de-768-touch')
    expect(flowErrors(errors)).toEqual([])
  })

  test('WHEN the Nova radios on the vehicle sale page are measured on a 768×1024 touch tablet THEN each radio row is at least 44 px high', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockNovaSaleVehicle(page)
    await page.goto(novaSaleUrl)
    const radios = page.locator('input[type=radio]')
    await expect(radios.first()).toBeVisible()
    const count = await radios.count()
    expect(count).toBeGreaterThan(0)
    for (let index = 0; index < count; index += 1) {
      const row = await box(radios.nth(index).locator('xpath=ancestor::label[1]'))
      expect(row.height, `radio ${index} row height at 768px`).toBeGreaterThanOrEqual(44)
      expect(row.width, `radio ${index} row width at 768px`).toBeGreaterThanOrEqual(44)
    }
    await shot(page, testInfo, 'sale-nova-radio-de-768-touch')
    expect(flowErrors(errors)).toEqual([])
  })
})

test.describe('Checkbox on a mouse desktop (AUT-2341)', () => {
  test.use({ viewport: DESKTOP, hasTouch: false })

  test('WHEN /inventory renders on a 1280×800 mouse desktop THEN the checkbox has no extra hit area', async ({ page }, testInfo) => {
    const checkbox = await openInventoryWithRow(page)
    const after = await checkbox.evaluate((element) => getComputedStyle(element, '::after').content)
    expect(after, 'no ::after on a fine pointer').toBe('none')
    await shot(page, testInfo, 'inventory-row-checkbox-de-1280-mouse')
  })
})
