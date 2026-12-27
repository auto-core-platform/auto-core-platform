import { expect, test, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import { createMockCustomer, createMockVehicleListItem } from './utils/mock-factories'
import { OLD_PAYER_ROW } from './utils/old-payer-rows'

/** AUT-1753: the owner hand-over takes a "valid from" day, shows a summary and reports bad days at the field. */
const previousOwner = createMockCustomer({ id: 'cust-old', first_name: 'Elisabeth', last_name: 'Wagner' })
const newOwner = createMockCustomer({ id: 'cust-new', first_name: 'Anna', last_name: 'Alpin' })
const vehicle = {
  ...createMockVehicleListItem({ id: 'veh-handover', plate: 'W-7741UA', make: 'Audi', model: 'A4 Avant' }),
  sales_orders: [],
  workshop_orders: [],
  invoices: [],
  customer: previousOwner,
}

function isoDay(offsetDays: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const ownerStart = isoDay(-400)
const handOverDay = isoDay(-21)
const today = isoDay(0)

/** `YYYY-MM-DD` as the dialog shows it (`TT.MM.JJJJ`). */
const deDay = (iso: string) => iso.split('-').reverse().join('.')
const beforeOwnerStartText = (start: string) => deVehicles.detail.changeCustomerDialog.dateBeforeOwnerStart.replace('{{date}}', deDay(start))

function partyOf(customer: typeof previousOwner, validFrom: string, validTo: string | null) {
  return {
    id: `party-${customer.id}`,
    vehicle_id: vehicle.id,
    customer_id: customer.id,
    role: 'OWNER',
    valid_from: validFrom,
    valid_to: validTo,
    source: 'MANUAL',
    notes: null,
    is_active: validTo === null,
    customer: { id: customer.id, type: 'PRIVATE', first_name: customer.first_name, last_name: customer.last_name, company_name: null },
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  }
}

type Patch = { customer_id: string | null; owner_valid_from?: string }

async function mockVehicle(page: Page, onPatch: (body: Patch) => { status: number; body: unknown }, currentOwnerStart = ownerStart) {
  let parties = [partyOf(previousOwner, currentOwnerStart, null)]
  const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/parties`), (route) =>
    route.fulfill(json({ data: parties, suggested_bill_to: null })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}`), (route) => {
    if (route.request().method() === 'PATCH') {
      const patch = route.request().postDataJSON() as Patch
      const result = onPatch(patch)
      if (result.status === 200) {
        parties = [
          partyOf(previousOwner, ownerStart, patch.owner_valid_from ?? null),
          partyOf(newOwner, patch.owner_valid_from ?? isoDay(0), null),
        ]
      }
      return route.fulfill(json(result.body, result.status))
    }
    return route.fulfill(json(vehicle))
  })
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) =>
    route.fulfill(json({ data: [newOwner, previousOwner], meta: { total: 2, page: 1, pageSize: 10, totalPages: 1 } })),
  )
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/inspection-records`), (route) => route.fulfill(json([])))
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${vehicle.id}/pickerl-open-order`), (route) => route.fulfill(json(null)))
  await page.route(AutoCorePage.apiRouteMatcher('/api/inspection-source-connections'), (route) => route.fulfill(json({ data: [] })))
}

async function openDialogWithNewOwner(page: Page) {
  await page.goto(`/vehicles/${vehicle.id}`)
  await page.getByRole('button', { name: deVehicles.detail.changeCustomer }).first().click()
  const dialog = page.getByRole('dialog', { name: deVehicles.detail.changeCustomerDialog.title })
  await dialog.getByRole('combobox').click()
  await page.getByRole('option', { name: /Anna Alpin/ }).click()
  return dialog
}

test.describe('Owner hand-over with valid-from day (AUT-1753)', () => {
  test('WHEN a past day is saved THEN the PATCH carries it, and Verlauf shows the previous owner ended on it', async ({ page }, testInfo) => {
    let sent: Patch | null = null
    await mockVehicle(page, (body) => {
      sent = body
      return { status: 200, body: vehicle }
    })
    const dialog = await openDialogWithNewOwner(page)
    await dialog.getByLabel(deVehicles.detail.changeCustomerDialog.validFrom).fill(handOverDay)
    await expect(dialog.getByTestId('owner-handover-summary')).toContainText('Elisabeth Wagner')
    await expect(dialog.getByTestId('owner-handover-summary')).toContainText('Anna Alpin')
    await testInfo.attach('owner-handover-summary-past-day-de', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }).click()
    await expect(dialog).toBeHidden()
    expect(sent).toEqual({ customer_id: 'cust-new', owner_valid_from: handOverDay })

    await page.getByRole('button', { name: deVehicles.parties.historyToggle.replace('{{count}}', '1') }).click()
    await expect(page.getByRole('row', { name: /Elisabeth Wagner/ })).toBeVisible()
    await page.getByRole('row', { name: /Elisabeth Wagner/ }).scrollIntoViewIfNeeded()
    await testInfo.attach('owner-handover-history-past-day-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the day lies in the future THEN the date field shows an error and nothing is sent', async ({ page }, testInfo) => {
    let sent = false
    await mockVehicle(page, () => {
      sent = true
      return { status: 200, body: vehicle }
    })
    const dialog = await openDialogWithNewOwner(page)
    await dialog.getByLabel(deVehicles.detail.changeCustomerDialog.validFrom).fill(isoDay(5))
    await dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }).click()
    await expect(dialog.getByRole('alert')).toHaveText(deVehicles.detail.changeCustomerDialog.dateInFuture)
    expect(sent).toBe(false)
    await testInfo.attach('owner-handover-future-day-error-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the day is before the current owner started THEN the date field shows an error and nothing is sent', async ({ page }, testInfo) => {
    let sent = false
    await mockVehicle(page, () => {
      sent = true
      return { status: 200, body: vehicle }
    })
    const dialog = await openDialogWithNewOwner(page)
    await dialog.getByLabel(deVehicles.detail.changeCustomerDialog.validFrom).fill(isoDay(-500))
    await dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }).click()
    await expect(dialog.getByRole('alert')).toHaveText(beforeOwnerStartText(ownerStart))
    expect(sent).toBe(false)
    await testInfo.attach('owner-handover-before-owner-start-error-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the API rejects the day THEN the error shows at the date field and the dialog stays open', async ({ page }, testInfo) => {
    await mockVehicle(page, () => ({
      status: 422,
      body: { statusCode: 422, code: 'VEHICLE_PARTY_INTERVAL_INVALID', message: 'rejected' },
    }))
    const dialog = await openDialogWithNewOwner(page)
    await dialog.getByLabel(deVehicles.detail.changeCustomerDialog.validFrom).fill(handOverDay)
    await dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }).click()
    await expect(dialog.getByRole('alert')).toHaveText(beforeOwnerStartText(ownerStart))
    await testInfo.attach('owner-handover-api-rejected-day-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the dialog opens without a new owner THEN there is no summary and saving says why (DE 1280 and 375)', async ({ page }, testInfo) => {
    await mockVehicle(page, () => ({ status: 200, body: vehicle }))
    await page.goto(`/vehicles/${vehicle.id}`)
    await page.getByRole('button', { name: deVehicles.detail.changeCustomer }).first().click()
    const dialog = page.getByRole('dialog', { name: deVehicles.detail.changeCustomerDialog.title })
    await expect(dialog.getByTestId('owner-handover-summary')).toHaveCount(0)
    const save = dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save })
    await expect(save).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(deVehicles.detail.changeCustomerDialog.sameOwner)
    await testInfo.attach('owner-change-no-new-owner-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
    await page.setViewportSize({ width: 375, height: 844 })
    await expect(dialog.getByTestId('owner-handover-summary')).toHaveCount(0)
    await expect(dialog.getByTestId('disabled-reason')).toBeVisible()
    await testInfo.attach('owner-change-no-new-owner-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN another owner is picked THEN the summary shows old and new, and picking the same owner again removes it', async ({ page }, testInfo) => {
    await mockVehicle(page, () => ({ status: 200, body: vehicle }))
    const dialog = await openDialogWithNewOwner(page)
    const summary = dialog.getByTestId('owner-handover-summary')
    await expect(summary).toContainText('Elisabeth Wagner')
    await expect(summary).toContainText('Anna Alpin')
    await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
    await testInfo.attach('owner-change-other-owner-summary-de', { body: await page.screenshot(), contentType: 'image/png' })

    await dialog.getByRole('combobox').click()
    await page.getByRole('option', { name: /Elisabeth Wagner/ }).click()
    await expect(dialog.getByTestId('owner-handover-summary')).toHaveCount(0)
    await expect(dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save })).toBeDisabled()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(deVehicles.detail.changeCustomerDialog.sameOwner)
    await testInfo.attach('owner-change-same-owner-no-summary-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the current owner was assigned today THEN today is accepted, the hint says the owner is replaced and the PATCH carries today', async ({ page }, testInfo) => {
    let sent: Patch | null = null
    await mockVehicle(
      page,
      (body) => {
        sent = body
        return { status: 200, body: vehicle }
      },
      today,
    )
    const dialog = await openDialogWithNewOwner(page)
    await expect(dialog.getByLabel(deVehicles.detail.changeCustomerDialog.validFrom)).toHaveValue(/.+/)
    await expect(dialog.getByText(deVehicles.detail.changeCustomerDialog.replacesToday)).toBeVisible()
    await expect(dialog.getByTestId('owner-handover-summary')).toHaveCount(0)
    await testInfo.attach('owner-handover-same-day-replace-hint-de', { body: await page.screenshot(), contentType: 'image/png' })
    await dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }).click()
    await expect(dialog).toBeHidden()
    expect(sent).toEqual({ customer_id: 'cust-new', owner_valid_from: today })
    await expect(page.getByText('Anna Alpin').first()).toBeVisible()
    await testInfo.attach('owner-handover-same-day-saved-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the current owner was assigned today and an earlier day is picked THEN the error names the start day and nothing is sent', async ({ page }, testInfo) => {
    let sent = false
    await mockVehicle(
      page,
      () => {
        sent = true
        return { status: 200, body: vehicle }
      },
      today,
    )
    const dialog = await openDialogWithNewOwner(page)
    await dialog.getByLabel(deVehicles.detail.changeCustomerDialog.validFrom).fill(isoDay(-1))
    await dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }).click()
    await expect(dialog.getByRole('alert')).toHaveText(deVehicles.detail.changeCustomerDialog.dateOnlyToday.replace('{{date}}', deDay(today)))
    expect(sent).toBe(false)
    await testInfo.attach('owner-handover-same-day-earlier-error-de', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('WHEN the dialog opens THEN the customer search has the focus and, after typing and closing, it is empty again', async ({ page }, testInfo) => {
    await mockVehicle(page, () => ({ status: 200, body: vehicle }))
    await page.goto(`/vehicles/${vehicle.id}`)
    await page.getByRole('button', { name: deVehicles.detail.changeCustomer }).first().click()
    const dialog = page.getByRole('dialog', { name: deVehicles.detail.changeCustomerDialog.title })
    const search = dialog.getByRole('combobox')
    await expect(search).toBeFocused()
    await testInfo.attach('owner-handover-search-focused-de', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.type('Zzz')
    await expect(page.locator('[cmdk-input]')).toHaveValue('Zzz')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeVisible()
    await search.click()
    await expect(page.locator('[cmdk-input]')).toHaveValue('')
    await testInfo.attach('owner-handover-search-cleared-de', { body: await page.screenshot(), contentType: 'image/png' })

    await page.keyboard.type('Qqq')
    await page.getByRole('option', { name: /Anna Alpin/ }).click()
    await search.click()
    await expect(page.locator('[cmdk-input]')).toHaveValue('')
  })

  test('375px: the dialog fits without page scroll and its controls are at least 44px high', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 })
    await mockVehicle(page, () => ({ status: 200, body: vehicle }))
    const dialog = await openDialogWithNewOwner(page)
    await expect(dialog.getByTestId('owner-handover-summary')).toBeVisible()
    for (const control of [
      dialog.getByLabel(deVehicles.detail.changeCustomerDialog.validFrom),
      dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.save }),
      dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.cancel }),
      dialog.getByRole('button', { name: deVehicles.detail.changeCustomerDialog.unassign }),
    ]) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    const box = (await dialog.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(375)
    await testInfo.attach('owner-handover-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
  })

  test('AUT-4697: WHEN cars still have the old payer THEN the list names payer and owner and can end them at once (375px)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 844 })
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-old-payers'), (route) => route.fulfill({ json: { data: [OLD_PAYER_ROW], total: 1, page: 1, limit: 25 } }))
    await page.goto('/vehicles/old-payers')
    await expect(page.getByRole('heading', { level: 1, name: deVehicles.oldPayers.title })).toBeVisible()
    await expect(page.getByText(/Elisabeth Wagner/)).toBeVisible()
    await expect(page.getByText(/Anna Alpin/)).toBeVisible()

    const end = page.getByRole('button', { name: deVehicles.oldPayers.end })
    await expect(end).toBeDisabled()
    await page.getByRole('checkbox', { name: deVehicles.oldPayers.selectAll }).check()
    await expect(end).toBeEnabled()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await testInfo.attach('old-payers-list-de-375', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
  })
})
