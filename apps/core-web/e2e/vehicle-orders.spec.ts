import { expect, test } from './fixtures/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { pageOverflow } from './utils/phone-layout'
import { mockVehicleOrders } from './utils/vehicle-order-mocks'

/** AUT-4544: vehicle orders on a phone, from the list to the order and its date dialog. */
test.use({ viewport: { width: 375, height: 800 } })

test('WHEN an overdue order is opened from the list THEN its dates can be changed on a phone', async ({ page }, testInfo) => {
  await mockVehicleOrders(page)

  await new AutoCorePage(page, 'Neue Bestellung').navigate('/vehicle-stock/orders')
  await expect(page.getByText('Liefertermin überfällig')).toBeVisible()
  await expect(page.getByText('Gefährdet')).toBeVisible()
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('vehicle-order-list-de-375', { body: await page.screenshot(), contentType: 'image/png' })

  await page.getByRole('link', { name: 'VO-2026-0001' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'VO-2026-0001' })).toBeVisible()
  await expect(page.getByTestId('vehicle-order-date-history')).toContainText('Lieferant verschiebt')
  // The description of an option is its main field, so it keeps a usable width on a phone.
  await expect
    .poll(async () => (await page.getByLabel('Bezeichnung Zeile 1').boundingBox())?.width ?? 0)
    .toBeGreaterThan(200)
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('vehicle-order-detail-de-375', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  })

  await page.getByRole('button', { name: 'Ändern: Zugesagt' }).click()
  const dialog = page.getByTestId('vehicle-order-date-dialog')
  await expect(dialog.getByText('Grund fehlt')).toBeVisible()
  await testInfo.attach('vehicle-order-date-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
