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
  await expect(hint).toContainText('Hinweise bestätigen')
  await expect(page.getByRole('button', { name: 'Kostenvoranschlag annehmen' })).toBeDisabled()
  await hint.scrollIntoViewIfNeeded()
  await testInfo.attach('approval-confirm-missing-hint-de-390', { body: await page.screenshot(), contentType: 'image/png' })

  await legal.locator('span').tap()
  await b2c.locator('span').tap()
  await expect(page.getByRole('checkbox', { name: /Hinweise gelesen/ })).toBeChecked()
  await expect(page.getByRole('checkbox', { name: /KSchG/ })).toBeChecked()
  await expect(hint).toHaveText('Noch nötig: Namen eintragen')

  await page.getByLabel('Vollständiger Name').fill('Erika Beispiel')
  await expect(hint).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Kostenvoranschlag annehmen' })).toBeEnabled()
  await testInfo.attach('approval-confirm-ready-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

/** AUT-3887: WHEN a customer wants to call, ask or decline, THEN each is a 44px target that fits the phone. */
test('call button, question and decline reason work on the approval page (390px)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const posted: unknown[] = []
  await page.route('**/api/public/estimate-approvals/**', (route) => {
    if (route.request().method() === 'POST') {
      posted.push(route.request().postDataJSON())
      return route.fulfill({ status: 204, body: '' })
    }
    const view = { ...createMockPublicEstimateView(), workshop_phone: '+43 1 234 56 78' }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view) })
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  await page.goto(`/approve/${TOKEN}`)

  const call = page.getByRole('link', { name: /Werkstatt anrufen/ })
  await expect(call).toHaveAttribute('href', 'tel:+4312345678')
  await expect.poll(async () => Math.round((await call.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)

  await page.getByRole('button', { name: 'Frage stellen' }).tap()
  await page.getByLabel('Ihre Frage *').fill('Geht es auch günstiger?')
  await page.getByRole('button', { name: 'Frage senden' }).tap()
  await expect(page.getByText('Frage gesendet. Die Werkstatt meldet sich.')).toBeVisible()
  expect(posted).toEqual([{ question: 'Geht es auch günstiger?' }])

  await page.getByRole('button', { name: 'Ablehnen' }).tap()
  const reason = page.getByRole('radio', { name: 'Zu teuer' })
  await reason.tap()
  await expect(reason).toBeChecked()
  await expect.poll(async () => Math.round((await reason.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: 'Ja, ablehnen' }).scrollIntoViewIfNeeded()
  await testInfo.attach('approval-call-question-decline-reason-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})
