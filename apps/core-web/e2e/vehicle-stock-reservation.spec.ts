import { expect, test, type Page, type Route, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { DE_VEHICLE_STOCK } from './helpers/de-vehicle-stock'
import { mockVehicleNovaStatus } from './helpers/vehicle-nova-status-mock'
import { createMockCustomer, createMockListResponse, createMockVehicleStockRow } from './utils/mock-factories'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-1703: a reservation carries validity, note, deposit and creator; expired ones are flagged and filterable. */
const VEHICLE_ID = 'veh-reserve-1'
const t = deVehicleStock.reservation
const customer = createMockCustomer({ id: 'cust-susi', first_name: 'Susi', last_name: 'Sorglos' })
const otherCustomer = createMockCustomer({ id: 'cust-max', first_name: 'Max', last_name: 'Muster' })

function isoDay(offsetDays: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offsetDays)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
const displayDay = (iso: string) => iso.split('-').reverse().join('.')

const freeVehicle = {
  id: VEHICLE_ID, year: 2022, make: 'Volvo', model: 'V60', vin: null, plate: null, color: null,
  stock_status: 'IN_STOCK', inventory_role: 'USED', mileage: 1000, cost_basis: 10000,
  first_registration_date: '2022-01-02', reserved_for_customer_id: null, reserved_for_customer: null,
  reserved_until: null, reservation_note: null, reservation_deposit: null, reserved_by: null, reservation_history: [],
  location_id: null, key_number: null, registration_certificate_no: null,
  ledger_entries: [], purchases: [], sales: [], workshop_orders: [],
}
const reservedVehicle = (until: string) => ({
  ...freeVehicle,
  stock_status: 'RESERVED',
  reserved_for_customer_id: customer.id,
  reserved_for_customer: { id: customer.id, first_name: 'Susi', last_name: 'Sorglos', company_name: null },
  reserved_until: until,
  reservation_note: 'Finanzierung in Prüfung',
  reservation_deposit: '500.00',
  reserved_by: { id: 'u-1', firstName: 'Anna', lastName: 'Verkauf', email: 'anna@example.com' },
  reservation_history: [
    {
      id: 'h-1', occurred_at: `${isoDay(-3)}T09:00:00.000Z`, event: 'RESERVED', actor_name: 'Anna Huber',
      customer_name: 'Susi Sorglos', previous_customer_name: null, reserved_until: until, note: 'Finanzierung in Prüfung',
    },
  ],
})

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockCommon(page: Page) {
  await mockVehicleNovaStatus(page, VEHICLE_ID)
  for (const path of ['/api/me/sites', '/api/saved-views']) {
    await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, []))
  }
  await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) =>
    json(route, { data: [], open_count: 0 }),
  )
  await page.route(AutoCorePage.apiRouteMatcher('/api/workshop/orders'), (route) => json(route, createMockListResponse([])))
  await page.route(AutoCorePage.apiRouteMatcher('/api/customers'), (route) => json(route, createMockListResponse([customer, otherCustomer])))
  for (const one of [customer, otherCustomer]) {
    await page.route(AutoCorePage.apiRouteMatcher(`/api/customers/${one.id}`), (route) => json(route, one))
  }
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Vehicle reservation details (AUT-1703)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN a validity of yesterday is typed THEN the field refuses it, and a later day saves', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCommon(page)
    const yesterday = isoDay(-1)
    const later = isoDay(3)
    let current: unknown = freeVehicle
    let patched: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => {
      if (route.request().method() === 'PATCH') {
        patched = route.request().postDataJSON() as Record<string, unknown>
        current = reservedVehicle(String(patched.reserved_until))
      }
      return json(route, current)
    })
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)

    await page.getByRole('button', { name: t.reserve }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').click()
    await page.getByText('Susi Sorglos').click()
    await dialog.getByRole('textbox', { name: t.until }).fill(displayDay(yesterday))
    await dialog.getByLabel(t.note).fill('Finanzierung in Prüfung')
    await dialog.getByLabel(t.deposit).fill('500')
    await expect(dialog.getByRole('alert')).toHaveText(t.blocked.untilPast)
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(t.blocked.untilPast)
    await expect(dialog.getByRole('button', { name: t.save })).toBeDisabled()
    await shot(page, testInfo, 'reservation-until-past-refused-de-375')
    await dialog.getByRole('textbox', { name: t.until }).fill(displayDay(later))
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(t.blocked.method)
    await dialog.getByRole('radio', { name: t.methods.BANK_TRANSFER }).check()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'reservation-dialog-filled-de-375')
    await dialog.getByRole('button', { name: t.save }).click()

    const summary = page.getByTestId('stock-reservation-summary')
    await expect(summary).toContainText(`Susi Sorglos bis ${displayDay(later)}`)
    await expect(summary).toContainText('Anna Verkauf')
    await expect(summary).toContainText('Finanzierung in Prüfung')
    await expect(summary.getByText(t.expired)).toHaveCount(0)
    expect(patched).toMatchObject({
      reserved_for_customer_id: customer.id,
      reserved_until: later,
      reservation_note: 'Finanzierung in Prüfung',
      reservation_deposit: 500,
      reservation_deposit_method: 'BANK_TRANSFER',
    })
    await expect(page.getByTestId('stock-reservation-history')).toContainText('Reserviert für Susi Sorglos')
    await shot(page, testInfo, 'reservation-saved-detail-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN a reservation is changed THEN it asks first and then saves the new customer', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCommon(page)
    let current: unknown = reservedVehicle(isoDay(3))
    const patches: Array<Record<string, unknown>> = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => {
      if (route.request().method() === 'PATCH') {
        const body = route.request().postDataJSON() as Record<string, unknown>
        patches.push(body)
        const before = reservedVehicle(isoDay(3))
        current = {
          ...before,
          reserved_for_customer_id: otherCustomer.id,
          reserved_for_customer: { id: otherCustomer.id, first_name: 'Max', last_name: 'Muster', company_name: null },
          reserved_until: body.reserved_until,
          reservation_note: body.reservation_note,
          reservation_deposit: body.reservation_deposit === null ? null : Number(body.reservation_deposit).toFixed(2),
          reservation_history: [
            {
              id: 'h-2', occurred_at: new Date().toISOString(), event: 'RESERVATION_CHANGED', actor_name: 'Anna Huber',
              customer_name: 'Max Muster', previous_customer_name: 'Susi Sorglos', reserved_until: body.reserved_until, note: null,
            },
            ...before.reservation_history,
          ],
        }
      }
      return json(route, current)
    })
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)

    await test.step('a valid reservation shows no expired badge', async () => {
      await expect(page.getByTestId('stock-reservation-summary')).toContainText(`bis ${displayDay(isoDay(3))}`)
      await expect(page.getByTestId('stock-reservation-summary').getByText(t.expired)).toHaveCount(0)
      await page.getByTestId('stock-reservation-summary').scrollIntoViewIfNeeded()
      await expectNoPageScroll(page)
      await shot(page, testInfo, 'reservation-valid-detail-de-375')
    })

    await test.step('changing the reservation asks first and saves the new customer', async () => {
      await page.getByRole('button', { name: t.change }).click()
      const confirm = page.getByRole('alertdialog')
      await expect(confirm).toContainText(t.confirm.change.title)
      expect(patches).toHaveLength(0)
      await shot(page, testInfo, 'reservation-change-confirm-de-375')

      await confirm.getByRole('button', { name: t.confirm.change.action }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByLabel(t.note)).toHaveValue('Finanzierung in Prüfung')
      await expect(dialog.getByLabel(t.deposit)).toHaveValue('500,00')
      await dialog.getByRole('combobox').click()
      await page.getByText('Max Muster', { exact: true }).click()
      // AUT-3574: Susi's deposit does not travel to Max.
      await expect(dialog.getByLabel(t.deposit)).toHaveValue('')
      await dialog.getByRole('radio', { name: t.resolutions.PAID_BACK }).check()
      await dialog.getByRole('radio', { name: t.payBackMethods.BANK_TRANSFER }).check()
      await shot(page, testInfo, 'reservation-change-deposit-empty-de-375')
      await dialog.getByRole('button', { name: t.save }).click()

      const summary = page.getByTestId('stock-reservation-summary')
      await expect(summary).toContainText('Max Muster bis')
      await expect(summary).not.toContainText('Susi Sorglos')
      await expect(summary).toContainText('Finanzierung in Prüfung')
      await expect(summary).not.toContainText('500,00')
      await expect(page.getByTestId('stock-reservation-history')).toContainText('Umreserviert von Susi Sorglos auf Max Muster')
      expect(patches).toHaveLength(1)
      expect(patches[0]).toMatchObject({
        reserved_for_customer_id: otherCustomer.id,
        reservation_note: 'Finanzierung in Prüfung',
        reservation_deposit: null,
        reservation_deposit_resolution: 'PAID_BACK',
        reservation_deposit_payback_method: 'BANK_TRANSFER',
        expected_reserved_for_customer_id: customer.id,
      })
      await summary.scrollIntoViewIfNeeded()
      await shot(page, testInfo, 'reservation-changed-de-375')
    })
    expect(errors).toEqual([])
  })

  test('WHEN the reservation is released THEN it asks first and then frees the vehicle', { tag: ['@golden-vehicle'] }, async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCommon(page)
    let current: unknown = reservedVehicle(isoDay(3))
    const patches: unknown[] = []
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => {
      if (route.request().method() === 'PATCH') {
        patches.push(route.request().postDataJSON())
        current = freeVehicle
      }
      return json(route, current)
    })
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)

    await page.getByRole('button', { name: t.release }).click()
    const dialog = page.getByRole('alertdialog')
    await expect(dialog).toContainText(t.confirm.release.title)
    expect(patches).toHaveLength(0)
    await expect(dialog.getByRole('button', { name: t.confirm.release.action })).toBeDisabled()
    await dialog.getByRole('radio', { name: t.resolutions.CUSTOMER_CREDIT }).check()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'reservation-release-confirm-de-375')

    await dialog.getByRole('button', { name: t.confirm.release.action }).click()
    await expect(page.getByText(t.none)).toBeVisible()
    expect(patches).toEqual([
      {
        reserved_for_customer_id: null, expected_reserved_for_customer_id: customer.id, expected_reserved_at: null,
        reservation_deposit_resolution: 'CUSTOMER_CREDIT',
      },
    ])
    await shot(page, testInfo, 'reservation-released-de-375')
    expect(errors).toEqual([])
  })

  test('WHEN the server rejects the reservation THEN the error shows and the dialog stays open', async ({ page }, testInfo) => {
    await mockCommon(page)
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) =>
      route.request().method() === 'PATCH' ? json(route, { message: 'Konflikt' }, 409) : json(route, freeVehicle),
    )
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)

    await page.getByRole('button', { name: t.reserve }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox').click()
    await page.getByText('Susi Sorglos').click()
    await dialog.getByRole('button', { name: t.save }).click()

    await expect(page.getByText('Konflikt').first()).toBeVisible()
    await expect(dialog).toBeVisible()
    await shot(page, testInfo, 'reservation-save-error-de-375')
  })

  test('WHEN a second tab reserves after the first THEN the stale tab is refused, names the reservation and keeps the deposit in the history', async ({ page: tabA, context }, testInfo) => {
    const tabB = await context.newPage()
    const patches: Array<Record<string, unknown>> = []
    const reservedAt = new Date().toISOString()
    const until = isoDay(3)
    const takenByMax = {
      ...reservedVehicle(until),
      reserved_for_customer_id: otherCustomer.id,
      reserved_for_customer: { id: otherCustomer.id, first_name: 'Max', last_name: 'Muster', company_name: null },
      reserved_at: reservedAt,
      reservation_note: null,
      reservation_deposit: '1000.00',
      reserved_by: { id: 'u-2', firstName: 'Bert', lastName: 'Verkauf', email: 'bert@example.com' },
      reservation_history: [
        {
          id: 'h-b', occurred_at: reservedAt, event: 'RESERVED', actor_name: 'Bert Verkauf', customer_name: 'Max Muster',
          previous_customer_name: null, reserved_until: until, deposit: '1000.00', previous_deposit: null, note: null,
        },
      ],
    }
    let current: unknown = freeVehicle
    for (const tab of [tabA, tabB]) {
      await mockCommon(tab)
      await tab.route(AutoCorePage.apiRouteMatcher(`/api/vehicle-stock/${VEHICLE_ID}`), (route) => {
        if (route.request().method() !== 'PATCH') return json(route, current)
        const body = route.request().postDataJSON() as Record<string, unknown>
        patches.push(body)
        if (current === freeVehicle) {
          current = takenByMax
          return json(route, current)
        }
        if (body.expected_reserved_at !== reservedAt) {
          return json(route, {
            code: 'VEHICLE_RESERVATION_CHANGED', message: 'x', customerId: otherCustomer.id, customerName: 'Max Muster',
            reservedByName: 'Bert Verkauf', reservedAt,
          }, 409)
        }
        current = {
          ...reservedVehicle(until),
          reservation_note: null,
          reservation_deposit: null,
          reservation_history: [
            {
              id: 'h-a', occurred_at: new Date().toISOString(), event: 'RESERVATION_CHANGED', actor_name: 'Anna Huber',
              customer_name: 'Susi Sorglos', previous_customer_name: 'Max Muster', reserved_until: until,
              deposit: null, previous_deposit: '1000.00', note: null,
            },
            ...takenByMax.reservation_history,
          ],
        }
        return json(route, current)
      })
    }

    const openDialog = async (tab: Page, name: string) => {
      await new AutoCorePage(tab, DE_VEHICLE_STOCK.stockList.addVehicle).navigate(`/vehicle-stock/${VEHICLE_ID}`)
      await tab.getByRole('button', { name: t.reserve }).click()
      const dialog = tab.getByRole('dialog')
      await dialog.getByRole('combobox').click()
      await tab.getByText(name, { exact: true }).click()
      return dialog
    }
    const dialogA = await openDialog(tabA, 'Susi Sorglos')
    const dialogB = await openDialog(tabB, 'Max Muster')
    await dialogB.getByLabel(t.deposit).fill('1000')
    await dialogB.getByRole('radio', { name: t.methods.BANK_TRANSFER }).check()
    await dialogB.getByRole('button', { name: t.save }).click()
    await expect(tabB.getByTestId('stock-reservation-summary')).toContainText('Max Muster')

    await tabA.bringToFront()
    await dialogA.getByRole('button', { name: t.save }).click()
    await expect(dialogA.getByTestId('reservation-conflict')).toHaveText(
      'Inzwischen für Max Muster reserviert (von Bert Verkauf).',
    )
    await expect(dialogA.getByRole('button', { name: t.cancel })).toBeVisible()
    await expectNoPageScroll(tabA)
    await shot(tabA, testInfo, 'reservation-conflict-de-375')

    await dialogA.getByRole('button', { name: t.confirm.change.action }).click()
    await expect(dialogA.getByLabel(t.deposit)).toHaveValue('')
    // AUT-4444: Max's money leaves the reservation, so the stale tab has to say what happens with it.
    await dialogA.getByRole('radio', { name: t.resolutions.PAID_BACK }).check()
    await dialogA.getByRole('radio', { name: t.payBackMethods.BANK_TRANSFER }).check()
    await shot(tabA, testInfo, 'reservation-conflict-rereserve-de-375')
    await dialogA.getByRole('button', { name: t.save }).click()

    const history = tabA.getByTestId('stock-reservation-history')
    await expect(history).toContainText('Umreserviert von Max Muster auf Susi Sorglos')
    await expect(history).toContainText('vorher')
    await expect(history).toContainText('1.000,00')
    expect(patches.at(-1)).toMatchObject({
      reserved_for_customer_id: customer.id,
      expected_reserved_for_customer_id: otherCustomer.id,
      expected_reserved_at: reservedAt,
      reservation_deposit: null,
      reservation_deposit_resolution: 'PAID_BACK',
      reservation_deposit_payback_method: 'BANK_TRANSFER',
    })
    await history.scrollIntoViewIfNeeded()
    await shot(tabA, testInfo, 'reservation-history-deposits-de-375')
  })

  test('WHEN the list shows reserved vehicles THEN reservee, validity and the expired flag show and the expired filter is sent', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockCommon(page)
    const expiredRow = {
      ...createMockVehicleStockRow({ id: 'veh-expired', make: 'Volvo', model: 'V60', stock_status: 'RESERVED' }),
      reserved_for_customer: { id: customer.id, first_name: 'Susi', last_name: 'Sorglos', company_name: null },
      reserved_until: isoDay(-1),
      reserved_by: { id: 'u-1', firstName: 'Anna', lastName: 'Verkauf', email: 'anna@example.com' },
    }
    const validRow = {
      ...createMockVehicleStockRow({ id: 'veh-valid', make: 'Audi', model: 'A4', stock_status: 'RESERVED' }),
      reserved_for_customer: { id: 'cust-max', first_name: 'Max', last_name: 'Muster', company_name: null },
      reserved_until: isoDay(2),
      reserved_by: null,
    }
    const requests: string[] = []
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock/capped-count'), (route) => json(route, { count: 1, capped: false }))
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-stock'), (route) => {
      const url = route.request().url()
      requests.push(url)
      if (url.includes('stock_status=RESERVATION_EXPIRED')) {
        return json(route, { data: [expiredRow], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })
      }
      return json(route, createMockListResponse([expiredRow, validRow]))
    })
    await new AutoCorePage(page, DE_VEHICLE_STOCK.stockList.addVehicle).navigate('/vehicle-stock')

    await expect(page.getByTestId('stock-reservation-info')).toHaveCount(2)
    await expect(page.getByTestId('stock-reservation-expired-badge')).toHaveCount(1)
    await expect(page.getByTestId('stock-reservation-info').first()).toContainText(`Susi Sorglos bis ${displayDay(isoDay(-1))}`)
    await expect(page.getByTestId('stock-reservation-expired-badge')).toBeVisible()
    await expect(page.getByTestId('stock-reservation-info').first()).toBeInViewport()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'stock-list-reservations-de-375')

    await page.getByRole('combobox', { name: deVehicleStock.stockList.statusFilterAria }).click()
    await page.getByRole('option', { name: deVehicleStock.stockList.reservationExpiredFilter }).click()
    await expect.poll(() => requests.some((url) => url.includes('stock_status=RESERVATION_EXPIRED'))).toBe(true)
    await expect(page.getByTestId('stock-reservation-info')).toHaveCount(1)
    await expect(page.getByTestId('stock-reservation-expired-badge')).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'stock-list-expired-filter-de-375')
    expect(errors).toEqual([])
  })
})
