import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { ensureDefaultScopeContextHandshake } from './utils/scope-context-handshake'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }

const LOCALES = [
  { language: 'de', copy: deVehicles },
  { language: 'en', copy: enVehicles },
] as const

const DEVELOPER_TEXT = /\bM1\b|\bRIS\b|\bWKO\b|engine/i

const DEVELOPER_WARNINGS = [
  { code: 'VEHICLE_CLASS_ASSUMED_M1', message: 'Vehicle class is not stored; §57a computation assumes ordinary M1 (Pkw) intervals.' },
  { code: 'WKO_GUIDANCE_NOT_RIS_VERIFIED', message: 'Interval and tolerance tables follow WKO guidance pages; they are not individually cross-checked against RIS §57a in this engine.' },
]

async function openVehicle(page: Page, language: string, width: number, extraWarnings: Array<{ code: string; message: string }>) {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  await ensureDefaultScopeContextHandshake(page)
  await page.setViewportSize({ width, height: 900 })
  const customer = createMockCustomer({ id: 'cust-1', first_name: 'Andrea', last_name: 'Steiner' })
  const vehicle = {
    ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', year: 2018, plate: 'FD-2487' }),
    first_registration_date: '2018-03-01',
    sales_orders: [], workshop_orders: [], invoices: [],
    customer,
    pickerl_due: {
      due_month: '2027-03',
      status: 'OK',
      rule_id: 'm1-legacy-pre-2027',
      warnings: [...DEVELOPER_WARNINGS, ...extraWarnings],
      last_inspected_on: null,
    },
  }
  const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  const quiet: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/inspection-source-connections', { data: [] }],
    [`/api/vehicles/${vehicle.id}/inspection-records`, []],
    [`/api/vehicles/${vehicle.id}/notices`, { data: [] }],
    [`/api/vehicles/${vehicle.id}/pickerl-open-order`, null],
    [`/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null }],
    [`/api/tyre-sets/by-vehicle/${vehicle.id}`, []],
    [`/api/tyre-sets/by-customer/${customer.id}`, []],
  ]
  for (const [path, body] of quiet) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill(json(vehicle)))
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByText(copyTitle(language), { exact: true }).first()).toBeVisible()
}

function copyTitle(language: string) {
  return (language === 'de' ? deVehicles : enVehicles).pickerlSection.title
}

test.describe('Pickerl info icon shows no developer text (AUT-2487)', () => {
  for (const { language, copy } of LOCALES) for (const width of [375, 1280]) {
    test(`WHEN the vehicle class is not stored and nothing else needs action THEN there is no Pickerl info icon (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width, [])

      await expect(page.getByRole('button', { name: copy.pickerlSection.warningsInfoAria })).toHaveCount(0)
      expect(await page.getByTestId('pickerl-section').innerText()).not.toMatch(DEVELOPER_TEXT)
      await testInfo.attach(`aut-2487-pickerl-no-info-icon-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN the Pickerl info icon is opened THEN its text has no M1, RIS, WKO or engine wording (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width, [
        { code: 'TRANSITION_2027_TOLERANCE', message: '2027 transition: legacy tolerance.' },
      ])

      const trigger = page.getByRole('button', { name: copy.pickerlSection.warningsInfoAria })
      await trigger.click()
      const popover = page.getByRole('dialog').or(page.locator('[data-radix-popper-content-wrapper]')).first()
      await expect(popover).toBeVisible()
      await expect(popover).toContainText(copy.pickerlSection.warnings.TRANSITION_2027_TOLERANCE.slice(0, 12))
      expect(await popover.innerText()).not.toMatch(DEVELOPER_TEXT)
      await testInfo.attach(`aut-2487-pickerl-info-user-text-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
