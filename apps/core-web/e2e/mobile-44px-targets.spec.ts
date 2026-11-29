import { expect, test, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockCursorList } from './utils/cursor-list-mock'
import { createMockInventoryItem, createMockListResponse, createMockWorkshopOrder } from './utils/mock-factories'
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

/** Put the call link just under the sticky header and grow the 375px frame until the pencil is fully on screen. */
async function frameCallAndPencil(page: Page, call: Locator, pencil: Locator) {
  await call.evaluate((element) => {
    const header = document.querySelector('#main-content > header')
    const headerHeight = header ? header.getBoundingClientRect().height : 0
    element.style.scrollMarginTop = `${headerHeight + 8}px`
    element.scrollIntoView({ block: 'start', inline: 'nearest' })
  })
  for (const height of [812, 1000, 1200, 1400]) {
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
    const pick = page.getByRole('button', { name: deWorkshop.orders.list.partsPickQueue })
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
    const order = createMockWorkshopOrder({
      id: 'w-detail',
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
    await tabs.first().scrollIntoViewIfNeeded()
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
    expect(Math.round(desktopCall.height), 'call customer desktop height').toBe(32)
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
