import { expect, test, type Page } from '@playwright/test'
import customersDe from '../../../locales/de/customers.json' with { type: 'json' }
import vehiclesDe from '../../../locales/de/vehicles.json' with { type: 'json' }
import { loadE2eFullstackFixture } from './fixture.ts'
import { gotoWithReadySession } from './harness.ts'

/**
 * AUT-1752: a legacy vehicle (customer_id, no OWNER row) keeps its previous customer in the
 * history after an owner change, and the previous customer sees the vehicle as ended.
 */
// Pre-existing shell warning on every page (see online-booking-otp.flow.spec.ts), unrelated to this flow.
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'

function collectBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes(KNOWN_SHELL_WARNING)) errors.push(`console: ${message.text()}`)
  })
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
  })
  return errors
}

test.describe('Full-stack vehicle owner change on a legacy vehicle (AUT-1752)', () => {
  test('Verlauf lists the previous customer with an end date and the customer sees the vehicle as ended', async ({
    page,
  }, testInfo) => {
    const fixture = loadE2eFullstackFixture()
    const errors = collectBrowserErrors(page)

    await gotoWithReadySession(page, `/vehicles/${fixture.legacyVehicleId}`)
    await page.getByRole('button', { name: vehiclesDe.detail.changeCustomer }).first().click()
    const dialog = page.getByRole('dialog', { name: vehiclesDe.detail.changeCustomerDialog.title })
    await dialog.getByRole('combobox').click()
    await page.getByPlaceholder(customersDe.search.searchPlaceholder).fill(fixture.legacyNewCustomerLabel.split(' ')[1]!)
    await page.getByRole('option', { name: new RegExp(fixture.legacyNewCustomerLabel) }).click()

    const saved = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/vehicles/${fixture.legacyVehicleId}`) &&
        response.request().method() === 'PATCH',
    )
    await dialog.getByRole('button', { name: vehiclesDe.detail.changeCustomerDialog.save }).click()
    expect((await saved).ok()).toBeTruthy()

    await page.getByRole('button', { name: vehiclesDe.parties.historyToggle.replace('{{count}}', '1') }).click()
    const history = page.getByRole('row', { name: new RegExp(fixture.legacyPreviousCustomerLabel) })
    await expect(history).toBeVisible()
    await history.scrollIntoViewIfNeeded()
    await expect(page.getByText(vehiclesDe.parties.historyEmpty)).toHaveCount(0)
    await testInfo.attach('vehicle-parties-history-previous-customer-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    await page.goto(`/customers/${fixture.legacyPreviousCustomerId}`)
    await page.getByRole('tab', { name: customersDe.detail.tabs.vehicles }).click()
    const vehiclesPanel = page.getByRole('tabpanel', { name: customersDe.detail.tabs.vehicles })
    await expect(vehiclesPanel).toContainText(fixture.legacyPlate)
    await expect(vehiclesPanel).toContainText(customersDe.detail.partyStatus.ended)
    await testInfo.attach('customer-vehicles-tab-ended-de', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })

    expect(errors).toEqual([])
  })
})
