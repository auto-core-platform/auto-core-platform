import { expect, test } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { mockPickerlVehicleDetail } from './helpers/pickerl-vehicle-detail-mocks'
import { collectPickerlBrowserErrors } from './utils/pickerl-browser-errors'
import deVehicles from '../../../locales/de/vehicles.json' with { type: 'json' }
import enVehicles from '../../../locales/en/vehicles.json' with { type: 'json' }

/** AUT-4238: from 19.05.2027 the new plaque of an inspected car ends in the tenth year at the latest. */
const VEHICLE_ID = 'veh-transition'
// The record dialog applies a suggestion only for today's date, so the browser clock is fixed to it.
const TODAY = '2028-09-15'

for (const { locale, copy, open, width } of [
  { locale: 'de', copy: deVehicles, open: 'Neue Plakette eintragen', width: 375 },
  { locale: 'en', copy: enVehicles, open: enVehicles.pickerlSection.recordPickerl, width: 1280 },
] as const) {
  test(`WHEN the new plaque is capped at the tenth year THEN 09/2029 and the reason are shown (${locale}, ${width})`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 800 })
    await page.clock.setFixedTime(new Date(`${TODAY}T10:00:00.000Z`))
    const errors = collectPickerlBrowserErrors(page)
    const empty = (body: string) => ({ status: 200, contentType: 'application/json', body })
    await page.route(AutoCorePage.apiRouteMatcher(`/api/vehicles/${VEHICLE_ID}/notices`), (route) => route.fulfill(empty('{"data":[]}')))
    await page.route(AutoCorePage.apiRouteMatcher(`/api/tyre-sets/by-vehicle/${VEHICLE_ID}`), (route) => route.fulfill(empty('[]')))
    await mockPickerlVehicleDetail(page, {
      vehicleId: VEHICLE_ID,
      locale,
      firstRegistrationDate: '2019-09-10',
      pickerlDue: {
        due_month: '2028-09',
        status: 'DUE_SOON',
        rule_id: 'm1-kfg42-from-2027-05-19',
        warnings: [],
        next_suggestion: {
          inspected_on: TODAY,
          year: 2029,
          month: 9,
          reason: 'CAPPED_AT_TENTH_YEAR',
          interval_years: 2,
          annual_from_age_years: 10,
        },
      },
    })
    await page.goto(`/vehicles/${VEHICLE_ID}`)

    await page.getByRole('button', { name: open }).first().click()
    const dialog = page.getByRole('dialog')
    const reason = dialog.getByTestId('pickerl-suggestion-reason')
    await expect(reason).toHaveText(copy.recordPickerlDialog.reason.cappedAtTenthYear.replace('{{years}}', '10'))
    await expect(dialog).toContainText('2029')
    await reason.scrollIntoViewIfNeeded()
    expect(errors).toEqual([])
    await testInfo.attach(`pickerl-capped-tenth-year-${locale}-${width}`, {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
}
