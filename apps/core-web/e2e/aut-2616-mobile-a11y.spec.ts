import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import {
  createMockAccountingProfile,
  createMockFinanceSettings,
  createMockLegalEntity,
  createMockListResponse,
  createMockWorkshopOrder,
} from './utils/mock-factories'
import { mockCommonSettingsApi } from './utils/settings-api-mocks'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import deNav from '../../../locales/de/nav.json' with { type: 'json' }
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { settledBoxes } from './utils/settled-boxes'

/** AUT-2616 (QA24-R14): named priority, low totals bar, no Strg K on phones, named "closed" checkboxes. */

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
const ORDER_ID = 'order-aut2616'

async function openOrder(page: Page) {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-2616' })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}`), (route) => route.fulfill(json(order)))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/check-in`), (route) => route.fulfill({ json: null }))
  await page.route(/\/api\/tyre-sets\/by-vehicle\//, (route) => route.fulfill(json([])))
  for (const sub of ['estimates', 'mechanic-findings', 'communications']) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/workshop/orders/${ORDER_ID}/${sub}`), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) =>
    route.fulfill(json(createMockListResponse([]))),
  )
  await page.goto(`/workshop/orders/${ORDER_ID}`)
}

test.describe('AUT-2616 order detail on phone', () => {
  test.use({ viewport: { width: 375, height: 812 } })

  test('priority select is named, default Normal, sits beside the title; totals bar is one row and one reason line, at most 72px', async ({
    page,
  }, testInfo) => {
    await openOrder(page)
    const title = page.getByText(deWorkshop.taskList.reportedIssue, { exact: true }).first()
    await expect(title).toBeVisible()

    const select = page.getByRole('combobox', { name: deWorkshop.taskList.priorityAria })
    await expect(select).toContainText(deWorkshop.taskList.priority.NORMAL)
    const boxes = await settledBoxes(page, { select, title })
    expect(boxes.select.x).toBeGreaterThan(boxes.title.x + boxes.title.width)
    expect(boxes.select.height).toBeGreaterThanOrEqual(44)
    await title.scrollIntoViewIfNeeded()
    await testInfo.attach('aut-2616-priority-de-375', { body: await page.screenshot(), contentType: 'image/png' })

    const totals = page.getByTestId('document-totals')
    await expect(totals).toBeVisible()
    expect((await settledBoxes(page, { totals })).totals.height).toBeLessThanOrEqual(72)
    await testInfo.attach('aut-2616-totals-bar-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-2616 Strg K hint', () => {
  test('phone menu sheet shows no shortcut hint', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ADMIN'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json(createMockListResponse([]))))
    await new AutoCorePage(page, '').navigate('/workshop/orders')
    await page.getByRole('navigation', { name: deNav.phoneNav.aria }).getByRole('button', { name: deNav.phoneNav.more }).click()
    const sheet = page.getByRole('dialog')
    await expect(sheet.getByRole('navigation', { name: deNav.aria.mainNavigation })).toBeVisible()
    await expect(sheet.locator('kbd')).toBeHidden()
    await testInfo.attach('aut-2616-menu-sheet-no-shortcut-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('desktop sidebar keeps the shortcut hint', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'ADMIN'))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => route.fulfill(json(createMockListResponse([]))))
    await new AutoCorePage(page, '').navigate('/workshop/orders')
    await expect(page.locator('kbd').first()).toBeVisible()
    await testInfo.attach('aut-2616-sidebar-shortcut-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

test.describe('AUT-2616 opening hours', () => {
  test('every "closed" checkbox is named with its weekday', async ({ page }, testInfo) => {
    const hours = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({
      weekday, isClosed: weekday === 7, openTime: '07:30', closeTime: '17:00', breakStart: null, breakEnd: null,
    }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) => route.fulfill(json(createMockFinanceSettings())))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays'), (route) => route.fulfill(json({ data: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/holidays/impact'), (route) => route.fulfill(json({ total: 0, conflicts: [] })))
    await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/settings'), (route) =>
      route.fulfill(json({ timezone: 'Europe/Vienna', slotMinutes: 30, holidayCountryIso: 'AT', holidaySubdivisionCode: null, openingHours: hours })),
    )
    await page.setViewportSize({ width: 375, height: 900 })
    await page.goto('/settings/hours')

    const weekdays = Object.values(deSettings.workshopHours.weekdays)
    for (const day of weekdays) {
      await expect(page.getByRole('checkbox', { name: deSettings.workshopHours.closedAria.replace('{{day}}', day) })).toBeVisible()
    }
    const names = await page.getByRole('checkbox').evaluateAll((boxes) => boxes.map((box) => box.getAttribute('aria-label')))
    const closedNames = names.filter((name) => name?.endsWith('geschlossen'))
    expect(new Set(closedNames).size).toBe(closedNames.length)
    expect(closedNames).toHaveLength(7)
    await testInfo.attach('aut-2616-closed-checkboxes-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})

/** (a): the grey profile box stays inside at 375/390 px and says the state once: badge + "Fehlend: …". */
const ENTITY = createMockLegalEntity({ id: 'legal-entity-aut2616', name: 'Erste GmbH', country_iso: 'AT' })

for (const width of [375, 390]) {
  test(`profile box keeps its text inside and shows badge plus missing list once (${width}px)`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 812 })
    await ensureDefaultScopeContextHandshake(page)
    for (const path of ['/api/me/sites', '/api/saved-views', '/api/finance/revenue-groups']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
    }
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([ENTITY])))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/legal-entities/${ENTITY.id}/accounting-profile`), (route) =>
      route.fulfill(
        json(
          createMockAccountingProfile({
            legal_entity_id: ENTITY.id,
            mapping_readiness: { is_ready: false, missing_fields: ['mapping_rules'], unmapped_categories: ['labor'] },
          }),
        ),
      ),
    )
    await page.route(AutoCorePage.apiRouteMatcher('/api/finance/settings'), (route) =>
      route.fulfill(json(createMockFinanceSettings({ lock_date: null }))),
    )
    for (const path of ['/api/brands', '/api/tenant-members', '/api/finance/accounting-exports']) {
      await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(createMockListResponse([]))))
    }
    await page.goto(`/settings/finance?subtab=accounting-export&legalEntityId=${ENTITY.id}`)

    const badge = page.getByText(/^Unvollständig: \d+ Angaben? fehl(?:t|en)$/)
    await expect(badge).toBeVisible()
    const box = badge.locator('xpath=ancestor::div[contains(@class,"bg-muted")][1]')
    const missing = box.getByText(/^Fehlend:/)
    await expect(missing).toBeVisible()
    // Anti-criterion: no third statement for the same state.
    await expect(page.getByText('Buchhaltungszuordnungen unvollständig')).toHaveCount(0)

    const boxRect = (await box.boundingBox())!
    for (const part of [badge, missing]) {
      const rect = (await part.boundingBox())!
      expect(rect.x).toBeGreaterThanOrEqual(boxRect.x)
      expect(rect.x + rect.width).toBeLessThanOrEqual(boxRect.x + boxRect.width + 1)
    }
    await missing.scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2616-profile-box-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}

/** (a) seller identity box: same pattern, badge + "Fehlend: …" only, inside the box at 375/390 px. */
for (const width of [375, 390]) {
  test(`seller box keeps its text inside and shows badge plus missing list once (${width}px)`, async ({ page }, testInfo) => {
    const entity = createMockLegalEntity({ id: 'le-seller-aut2616', name: 'Example GmbH' })
    await page.setViewportSize({ width, height: 812 })
    await mockCommonSettingsApi(page)
    await page.route(AutoCorePage.apiRouteMatcher('/api/saved-views'), (route) => route.fulfill(json([])))
    await page.route(AutoCorePage.apiRouteMatcher('/api/legal-entities'), (route) => route.fulfill(json([entity])))
    await page.goto(`/settings/legal-entities/${entity.id}/invoice-data`)

    const box = page.locator('div.rounded-md.bg-muted\\/50').filter({ has: page.getByText(/^Fehlend:/) })
    const badge = box.getByText(/^Unvollständig: \d+ Angaben? fehl(?:t|en)$/)
    await expect(badge).toBeVisible()
    const missing = box.getByText(/^Fehlend:/)
    await expect(missing).toBeVisible()
    await expect(page.getByText('Verkäuferidentität unvollständig')).toHaveCount(0)

    const boxRect = (await box.boundingBox())!
    for (const part of [badge, missing]) {
      const rect = (await part.boundingBox())!
      expect(rect.x).toBeGreaterThanOrEqual(boxRect.x)
      expect(rect.x + rect.width).toBeLessThanOrEqual(boxRect.x + boxRect.width + 1)
    }
    await missing.scrollIntoViewIfNeeded()
    await testInfo.attach(`aut-2616-seller-box-de-${width}`, { body: await page.screenshot(), contentType: 'image/png' })
  })
}
