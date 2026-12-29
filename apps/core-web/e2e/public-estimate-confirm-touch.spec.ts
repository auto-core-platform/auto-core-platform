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

/** AUT-3886: one task is left out; the total follows and the choice is sent with the approval. */
test('a deselected task lowers the total and is sent with the approval (390px)', async ({ page }, testInfo) => {
  const errors = trackErrors(page)
  const [line] = createMockPublicEstimateView().lines
  const lines = [
    { ...line, task_key: '1', description: 'Bremsbeläge vorne', net: '133.40', tax: '26.68', gross: '160.08' },
    { ...line, task_key: '2', description: 'Motoröl 5W-30', net: '99.99', tax: '20.00', gross: '119.99' },
  ]
  const view = createMockPublicEstimateView({
    tasks: [
      { key: '1', title: 'Bremsen erneuern', mandatory: false },
      { key: '2', title: 'Ölwechsel', mandatory: false },
    ],
    lines,
    totals: { total_net: '233.39', total_tax: '46.68', total_gross: '280.07', tax_breakdown: [] },
  })
  let decisionBody: unknown
  await page.route('**/api/public/estimate-approvals/**', (route) => {
    const request = route.request()
    const body = request.url().endsWith('/selection')
      ? { lines, totals: { total_net: '133.40', total_tax: '26.68', total_gross: '160.08', tax_breakdown: [] } }
      : request.method() === 'POST'
        ? { decision: 'APPROVED', decided_at: new Date().toISOString() }
        : view
    if (request.method() === 'POST' && !request.url().endsWith('/selection')) decisionBody = request.postDataJSON()
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  await page.goto(`/approve/${TOKEN}`)

  const oilRow = page.locator('label[for="estimate-task-2"]')
  await expect(oilRow).toBeVisible()
  await expect.poll(async () => Math.round((await oilRow.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  await oilRow.locator('span').first().tap()
  await expect(page.getByRole('checkbox', { name: /Ölwechsel/ })).not.toBeChecked()
  await expect(page.getByText(/160,08/).last()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await testInfo.attach('approval-task-deselected-de-390', { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })

  await page.locator('label[for="approval-legal"] span').tap()
  await page.locator('label[for="approval-b2c"] span').tap()
  await page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' }).tap()
  await expect(page.getByText('Nicht ausgeführt: Ölwechsel')).toBeVisible()
  expect(decisionBody).toMatchObject({ declined_task_keys: ['2'] })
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

  await page.getByRole('button', { name: 'Nicht beauftragen' }).tap()
  const reason = page.getByRole('radio', { name: 'Zu teuer' })
  await reason.tap()
  await expect(reason).toBeChecked()
  await expect.poll(async () => Math.round((await reason.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: 'Ja, nicht beauftragen' }).scrollIntoViewIfNeeded()
  await testInfo.attach('approval-call-question-decline-reason-de-390', { body: await page.screenshot(), contentType: 'image/png' })
  expect(errors).toEqual([])
})

test.describe('English customer (AUT-3884)', () => {
  test.use({ locale: 'en-GB', viewport: { width: 375, height: 844 } })

  test('WHEN an English customer opens the link THEN page and notices are English and switching keeps the input', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    const view = createMockPublicEstimateView()
    const body = JSON.stringify({
      ...view,
      document: { ...view.document, language: 'en' },
      legal_en: { text_version: 'kv-legal-en-v2', text_sha256: 'def', paragraphs: ['This cost estimate is non-binding.'] },
    })
    await page.route('**/api/public/estimate-approvals/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body }))
    await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
    await page.goto(`/approve/${TOKEN}`)

    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByText('This cost estimate is non-binding.')).toBeVisible()
    await page.getByRole('checkbox', { name: /read the notices/ }).click()
    await page.getByLabel('First name').fill('Erika')
    await page.getByLabel('Last name').fill('Beispiel')

    const german = page.getByRole('button', { name: 'DE', exact: true })
    await expect(async () => {
      const box = await german.boundingBox()
      expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(44)
      expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(44)
    }).toPass()
    await german.tap()
    await expect(page.getByRole('checkbox', { name: /Hinweise gelesen/ })).toBeChecked()
    await expect(page.getByLabel('Vorname')).toHaveValue('Erika')
    await expect(page.getByLabel('Nachname')).toHaveValue('Beispiel')
    await page.getByRole('button', { name: 'EN', exact: true }).tap()

    await page.getByText('German original (this version applies)').click()
    await expect(page.getByTestId('legal-paragraphs').locator('[lang="de"]')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    expect(errors).toEqual([])
    await testInfo.attach('approval-english-with-german-original-en-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
