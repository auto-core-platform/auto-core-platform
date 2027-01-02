import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { createMockPublicEstimateView } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-3873: the link of a cancelled or invoiced order offers no decision. The API is mocked; the order rule
 * itself is covered in apps/core-api.
 */

const TOKEN = 'D'.repeat(43)
const API_SUFFIX = `/api/public/estimate-approvals/${TOKEN}`
const CLOSED = { status: 410, urlSuffix: API_SUFFIX }
const closedBody = JSON.stringify({ code: 'ESTIMATE_ORDER_CLOSED', message: 'closed' })

async function open375(page: Page) {
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  await page.setViewportSize({ width: 375, height: 700 })
}

async function attach(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot({ fullPage: true }), contentType: 'image/png' })
}

async function checkClosedLink(page: Page, message: string, approveLabel: string) {
  const errors = trackErrors(page, CLOSED)
  await open375(page)
  const ok = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
  await page.route('**/api/public/estimate-approvals/**', (route) => {
    const url = route.request().url()
    if (url.endsWith('/contact')) return route.fulfill(ok({ phone: '+43 1 234 56 78' }))
    // AUT-4239: a dead link still answers whether there is something to withdraw from.
    if (url.endsWith('/withdrawal')) return route.fulfill(ok({ withdrawal: null }))
    return route.fulfill({ status: 410, contentType: 'application/json', body: closedBody })
  })
  await page.goto(`/approve/${TOKEN}`)
  await expect(page.getByRole('alert')).toContainText(message)
  await expect(page.getByRole('button', { name: approveLabel })).toHaveCount(0)
  await expect(page.getByRole('link', { name: /\+43 1 234 56 78/ })).toHaveAttribute('href', 'tel:+4312345678')
  expect(errors).toEqual([])
}

test.describe('Approval link of a cancelled or invoiced order (AUT-3873)', () => {
  // A dead link follows the browser language (AUT-3884).
  test.use({ locale: 'de-AT' })

  test('the link says the estimate is no longer valid and offers no accept button', async ({ page }, testInfo) => {
    await checkClosedLink(
      page,
      'Dieser Kostenvoranschlag ist nicht mehr gültig. Bitte wenden Sie sich an die Werkstatt.',
      'Zahlungspflichtig beauftragen',
    )
    await attach(page, testInfo, 'approval-link-order-closed-de-375')
  })

  test('the same message in English', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await checkClosedLink(page, 'This estimate is no longer valid. Please contact the workshop.', 'Order with obligation to pay')
    await attach(page, testInfo, 'approval-link-order-closed-en-375')
  })

  test('the order closes while the page is open: accepting shows the message and removes the form', async ({ page }, testInfo) => {
    const errors = trackErrors(page, CLOSED)
    await open375(page)
    await page.route('**/api/public/estimate-approvals/**', (route) =>
      route.request().method() === 'POST'
        ? route.fulfill({ status: 410, contentType: 'application/json', body: closedBody })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(createMockPublicEstimateView()) }),
    )

    await page.goto(`/approve/${TOKEN}`)
    await page.getByRole('checkbox', { name: /Hinweise gelesen/ }).click()
    await page.getByRole('checkbox', { name: /unverbindliche Erklärung/ }).click()
    await page.getByLabel('Vorname').fill('Max')
    await page.getByLabel('Nachname').fill('Mustermann')
    await page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' }).click()

    await expect(page.getByRole('alert')).toContainText('Dieser Kostenvoranschlag ist nicht mehr gültig.')
    await expect(page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' })).toHaveCount(0)
    await expect(page.getByText('Danke, Ihr Auftrag')).toHaveCount(0)
    expect(errors).toEqual([])
    await attach(page, testInfo, 'approval-accept-refused-order-closed-de-375')
  })
})
