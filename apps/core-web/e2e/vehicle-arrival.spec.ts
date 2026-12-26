import { expect, test, type Page, type Route, type TestInfo } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { expectNoPageScroll } from './utils/phone-layout'
import { trackErrors } from './utils/track-errors'
import deVehicleStock from '../../../locales/de/vehicleStock.json' with { type: 'json' }

/** AUT-4603: the check when a car arrives, and the list of open transport damages. */
const t = deVehicleStock.arrival

const car = {
  id: 'veh-arrival-1', vin: 'WVWZZZCDZNW000001', make: 'Volkswagen', model: 'Golf', plate: null,
  mileage: 12, trade_in: false, ordered_options: [{ label_de: 'Anhängerkupplung', label_en: 'Tow bar' }],
}

const claim = {
  id: 'claim-1', against: 'CARRIER', status: 'OPEN', vendor_id: 'ven-1',
  vendor: { id: 'ven-1', name: 'Spedition Huber', claim_follow_up_days: 7 },
  reported_on: null, claim_number: 'S-118', expected_amount: '600.00', refund_amount: null,
  refund_ledger_entry_id: null, follow_up_on: null, repair_cost: '600.00', difference: '600.00',
  check: {
    id: 'check-1', missing_items: [], damages: [{ id: 'damage-1', place: 'Stoßfänger hinten', has_photo: false }],
    vehicle: { id: car.id, vin: car.vin, make: car.make, model: car.model, plate: null },
  },
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })

async function mockGet(page: Page, path: string, body: unknown) {
  await page.route(AutoCorePage.apiRouteMatcher(path), (route) => json(route, body))
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Arrival check and transport damages (AUT-4603)', () => {
  test.use({ viewport: { width: 375, height: 844 } })

  test('WHEN the car is chosen THEN one more tap saves a check without a finding', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockGet(page, '/api/me/sites', [])
    await mockGet(page, '/api/vehicle-arrival-checks/candidates', [car])
    let sent: Record<string, unknown> | null = null
    await page.route(AutoCorePage.apiRouteMatcher('/api/vehicle-arrival-checks'), (route) => {
      sent = route.request().postDataJSON() as Record<string, unknown>
      return json(route, { id: 'check-1', has_findings: false }, 201)
    })
    await new AutoCorePage(page, t.title).navigate('/vehicle-stock/arrival')

    await page.getByRole('button', { name: new RegExp(car.vin) }).click()
    const allOk = page.getByRole('button', { name: t.allOk })
    await expect(allOk).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'arrival-check-chosen-car-de-375')
    await allOk.click()

    await expect(page.getByText(t.saved)).toBeVisible()
    await expect.poll(() => sent).toMatchObject({ vehicle_id: car.id })
    expect(errors).toEqual([])
  })

  test('WHEN transport damages are open THEN the list and its dialogs fit a phone', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await mockGet(page, '/api/me/sites', [])
    await mockGet(page, '/api/vendors', { data: [claim.vendor], total: 1, page: 1, limit: 50 })
    await mockGet(page, '/api/vehicle-arrival-checks/claims', { data: [claim], meta: { total: 1, page: 1, limit: 20, pageCount: 1 } })
    await new AutoCorePage(page, t.claims.title).navigate('/vehicle-stock/transport-damages')

    const edit = page.getByRole('button', { name: t.claims.edit })
    await expect(page.getByText('S-118')).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'transport-damages-list-de-375')

    await edit.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: t.claims.edit })).toBeVisible()
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'transport-claim-edit-dialog-de-375')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: t.claims.refund }).click()
    await expect(dialog.getByRole('heading', { name: t.claims.refund })).toBeVisible()
    await expect(dialog.getByTestId('disabled-reason')).toHaveText(t.claims.refundBlocked)
    await expectNoPageScroll(page)
    await shot(page, testInfo, 'transport-claim-refund-dialog-de-375')
    expect(errors).toEqual([])
  })
})
