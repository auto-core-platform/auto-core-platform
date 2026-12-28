import { test, expect } from './fixtures/test'
import { createMockPublicEstimateView } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

const TOKEN = 'C'.repeat(43)

/** AUT-1936: both confirmations on the public approval page are >= 44px tap rows and say what is still missing. */
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

test('approval confirmations are 44px tap rows and the hint lists what is missing (390px)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  await page.route('**/api/public/estimate-approvals/**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockPublicEstimateView()) }),
  )
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  await page.goto(`/approve/${TOKEN}`)

  const legal = page.locator('label[for="approval-legal"]')
  const b2c = page.locator('label[for="approval-b2c"]')
  await expect(legal).toBeVisible()
  for (const row of [legal, b2c]) {
    const box = await row.boundingBox()
    expect(box!.height).toBeGreaterThanOrEqual(44)
  }

  const hint = page.getByTestId('approval-missing')
  // AUT-3885: the customer's name is proposed; clearing it makes it a missing item again.
  await expect(page.getByLabel('Vorname')).not.toHaveValue('')
  await page.getByLabel('Vorname').fill('')
  await expect(hint).toContainText('Hinweise bestätigen')
  await expect(page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' })).toBeDisabled()
  await hint.scrollIntoViewIfNeeded()
  await testInfo.attach('approval-confirm-missing-hint-de-390', { body: await page.screenshot(), contentType: 'image/png' })

  await legal.locator('span').tap()
  await b2c.locator('span').tap()
  await expect(page.getByRole('checkbox', { name: /Hinweise gelesen/ })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /KSchG/ })).toBeChecked()
  await expect(hint).toHaveText('Noch nötig: Vor- und Nachname eintragen')

  await page.getByLabel('Vorname').fill('Erika')
  await expect(hint).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' })).toBeEnabled()
  // AUT-3885: statement and total price sit directly above the order button, without sideways scrolling.
  await expect(async () => {
    const summary = await page.getByTestId('order-summary').boundingBox()
    const order = await page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' }).boundingBox()
    expect(Math.round(order!.y - (summary!.y + summary!.height))).toBeLessThanOrEqual(12)
    expect(Math.round(order!.height)).toBeGreaterThanOrEqual(44)
  }).toPass()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' }).scrollIntoViewIfNeeded()
  await testInfo.attach('approval-confirm-ready-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
