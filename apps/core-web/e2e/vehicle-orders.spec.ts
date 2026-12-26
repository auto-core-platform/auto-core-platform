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

test('WHEN a signed customer order is opened THEN the customer part and its PDF are shown', async ({ page }, testInfo) => {
  await mockVehicleOrders(page, {
    customer_id: 'customer-order-1',
    customer_name: 'Erika Mustermann',
    agreed_price_gross: '34800.00',
    contract_date: '2026-02-10',
    deposit_note: '1.000 € per Überweisung',
    signature_state: 'SIGNED',
    documents: [{ id: 'document-1', version: 1, customer_name: 'Erika Mustermann', signed_on: '2026-02-10', size_bytes: 1024, createdAt: '2026-02-10T09:00:00.000Z' }],
    customer_changes: [{ id: 'customer-change-1', kind: 'ASSIGNED', customer_id: 'customer-order-1', customer_name: 'Erika Mustermann', reason: null, user_name: 'Olga Owner', createdAt: '2026-02-09T09:00:00.000Z' }],
  })

  await new AutoCorePage(page, 'VO-2026-0001').navigate('/vehicle-stock/orders/vehicle-order-a11y-1')
  const card = page.getByTestId('vehicle-order-customer')
  await expect(card.getByTestId('vehicle-order-signature')).toHaveText('Unterschrieben')
  await expect(card.getByTestId('vehicle-order-documents')).toContainText('Version 1')
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('vehicle-order-customer-signed-de-375', { body: await card.screenshot(), contentType: 'image/png' })

  await card.getByRole('button', { name: 'Kunde tritt zurück' }).click()
  const withdrawal = page.getByTestId('vehicle-order-withdraw-dialog')
  await expect(withdrawal).toContainText('1.000 € per Überweisung')
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('vehicle-order-withdraw-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN a stock order is given to a customer THEN the dialog asks for customer and price on a phone', async ({ page }, testInfo) => {
  await mockVehicleOrders(page)

  await new AutoCorePage(page, 'VO-2026-0001').navigate('/vehicle-stock/orders/vehicle-order-a11y-1')
  await page.getByRole('button', { name: 'Kunde zuordnen' }).click()
  const dialog = page.getByTestId('vehicle-order-customer-dialog')
  await expect(dialog.getByText('Bitte einen Kunden wählen')).toBeVisible()
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('vehicle-order-customer-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})

test('WHEN the signed order of a customer is uploaded THEN the dialog asks for PDF and signing date on a phone', async ({ page }, testInfo) => {
  await mockVehicleOrders(page, {
    customer_id: 'customer-order-1',
    customer_name: 'Erika Mustermann',
    agreed_price_gross: '34800.00',
  })

  await new AutoCorePage(page, 'VO-2026-0001').navigate('/vehicle-stock/orders/vehicle-order-a11y-1')
  await page.getByRole('button', { name: 'Unterschrift hochladen' }).click()
  const dialog = page.getByTestId('vehicle-order-upload-dialog')
  await expect(dialog.getByText('Bitte ein PDF wählen')).toBeVisible()
  await expect.poll(() => pageOverflow(page)).toBeLessThanOrEqual(0)
  await testInfo.attach('vehicle-order-upload-dialog-de-375', { body: await page.screenshot(), contentType: 'image/png' })
})
