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
  await page.getByLabel('Vollständiger Name').fill('Erika Beispiel')
  await page.getByRole('button', { name: 'Kostenvoranschlag annehmen' }).tap()
  await expect(page.getByText('Nicht ausgeführt: Ölwechsel')).toBeVisible()
  expect(decisionBody).toMatchObject({ declined_task_keys: ['2'] })
  expect(errors).toEqual([])
})
