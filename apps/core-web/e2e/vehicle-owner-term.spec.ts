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

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

const newOwner = createMockCustomer({ id: 'cust-new', first_name: 'Anna', last_name: 'Alpin' })

async function openVehicle(page: Page, language: string, width: number) {
  const owner = createMockCustomer({ id: 'cust-owner', first_name: 'Berta', last_name: 'Holzer' })
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  await ensureDefaultScopeContextHandshake(page)
  await page.setViewportSize({ width, height: 900 })
  const vehicle = {
    ...createMockVehicleListItem({ make: 'Ford', model: 'Focus', year: 2018, plate: 'FD-1755' }),
    first_registration_date: null,
    sales_orders: [], workshop_orders: [], invoices: [],
    customer: owner,
    pickerl_due: { due_month: null, status: 'UNKNOWN', rule_id: 'm1-legacy-pre-2027', warnings: [], last_inspected_on: null },
  }
  const quiet: Array<[string, unknown]> = [
    ['/api/me/sites', []],
    ['/api/saved-views', []],
    ['/api/inspection-source-connections', { data: [] }],
    [`/api/vehicles/${vehicle.id}/inspection-records`, []],
    [`/api/vehicles/${vehicle.id}/notices`, { data: [] }],
    [`/api/vehicles/${vehicle.id}/pickerl-open-order`, null],
    [`/api/tyre-sets/by-vehicle/${vehicle.id}`, []],
    [`/api/tyre-sets/by-customer/${owner.id}`, []],
    [`/api/vehicles/${vehicle.id}/parties`, { data: [], suggested_bill_to: null }],
  ]
  for (const [path, body] of quiet) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json(body)))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill(json({ data: [newOwner], meta: { total: 1, page: 1, pageSize: 10, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => route.fulfill(json(vehicle)))
  await page.goto(`/vehicles/${vehicle.id}`)
  await expect(page.getByTestId('vehicle-customer-link')).toBeVisible()
}

async function openVehicleList(page: Page, language: string, width: number) {
  await page.addInitScript((lang) => window.localStorage.setItem('acp:ui-language', lang), language)
  await ensureDefaultScopeContextHandshake(page)
  await page.setViewportSize({ width, height: 900 })
  const owner = createMockCustomer({ id: 'cust-owner', first_name: 'Berta', last_name: 'Holzer' })
  const item = createMockVehicleListItem({ make: 'Ford', model: 'Focus', plate: 'FD-1755', customer: owner })
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => route.fulfill(json([])))
  }
  await page.route(AutoCorePage.apiRouteMatcher('/api/vehicles'), (route) =>
    route.fulfill(json({ data: [item], meta: { total: 1, page: 1, pageSize: 25, totalPages: 1 } })),
  )
  await page.goto('/vehicles')
  await expect(page.getByText('FD-1755').first()).toBeVisible()
}

test.describe('Vehicle owner term (AUT-1755)', () => {
  for (const { language, copy } of LOCALES) for (const width of [375, 1280]) {
    test(`WHEN the detail page opens THEN the owner action is the only one and uses one term (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width)

      await expect(page.getByRole('button', { name: copy.detail.changeCustomer })).toBeVisible()
      await expect(page.getByText(copy.detail.customer, { exact: true })).toBeVisible()
      await testInfo.attach(`aut-1755-vehicle-owner-card-${language}-${width}`, {
        body: await page.screenshot({ fullPage: true }),
        contentType: 'image/png',
      })
    })

    test(`WHEN the add-party dialog opens THEN Halter is not a role to pick (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width)

      await page.getByRole('button', { name: copy.parties.add }).click()
      await page.getByRole('combobox', { name: copy.parties.dialog.role }).click()
      await expect(page.getByRole('option').first()).toBeVisible()
      await expect(page.getByRole('option', { name: copy.detail.customer, exact: true })).toHaveCount(0)
      await testInfo.attach(`aut-1755-add-party-roles-without-owner-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN the edit dialog opens THEN the owner is read-only (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width)

      await page.getByRole('button', { name: copy.detail.editVehicle }).click()
      await expect(page.getByTestId('vehicle-dialog-customer')).toContainText('Berta Holzer')
      await testInfo.attach(`aut-1755-edit-dialog-owner-read-only-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
    test(`WHEN the owner is changed THEN the toast uses the same term (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicle(page, language, width)

      await page.getByRole('button', { name: copy.detail.changeCustomer }).first().click()
      const dialog = page.getByRole('dialog', { name: copy.detail.changeCustomerDialog.title })
      await dialog.getByRole('combobox').click()
      await page.getByRole('option', { name: /Anna Alpin/ }).click()
      await dialog.getByRole('button', { name: copy.detail.changeCustomerDialog.save }).click()
      await expect(page.getByText(copy.detail.customerUpdated, { exact: true })).toBeVisible()
      await testInfo.attach(`aut-1755-owner-changed-toast-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })

    test(`WHEN the vehicle list opens THEN the owner column uses the same term (${language} ${width})`, async ({ page }, testInfo) => {
      await openVehicleList(page, language, width)

      // Phone widths render cards (owner name as subtitle) instead of a table header.
      if (width >= 1024) await expect(page.getByRole('columnheader', { name: copy.list.columns.customer })).toBeVisible()
      else await expect(page.getByText('Berta Holzer').first()).toBeVisible()
      await testInfo.attach(`aut-1755-vehicle-list-owner-column-${language}-${width}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
