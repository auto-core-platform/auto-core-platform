import type { Page } from '@playwright/test'
import { test, expect } from './fixtures/test'
import { createMockPublicEstimateView } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-1924: the approval link stays readable after the customer decided, and expired or replaced estimates
 * answer with their own text. The API is mocked; the backend contract is covered in apps/core-api.
 */

const TOKEN = 'C'.repeat(43)
const DECIDED_AT = '2026-12-06T06:12:00.000Z'

async function open375(page: Page) {
  await page.route('**/socket.io/**', (route) => route.fulfill({ status: 403, body: '' }))
  await page.setViewportSize({ width: 375, height: 900 })
}

test.describe('Approval link after the decision (AUT-1924)', () => {
  test('approve, then reload: the link shows the decision, positions and total, and offers no form', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open375(page)
    let decided = false
    await page.route('**/api/public/estimate-approvals/**', async (route) => {
      if (route.request().url().endsWith('/pdf')) {
        return route.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 stub' })
      }
      if (route.request().method() === 'POST') {
        decided = true
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ decision: 'APPROVED', decided_at: DECIDED_AT, confirmation_email: 'max.mustermann@example.at' }),
        })
      }
      const view = createMockPublicEstimateView(
        decided ? { decision: { decision: 'APPROVED', decided_at: DECIDED_AT } } : {},
      )
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view) })
    })

    await page.goto(`/approve/${TOKEN}`)
    await page.getByRole('checkbox', { name: /Hinweise gelesen/ }).click()
    await page.getByRole('checkbox', { name: /unverbindliche Erklärung/ }).click()
    await page.getByLabel('Vorname').fill('Max')
    await page.getByLabel('Nachname').fill('Mustermann')
    await page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' }).click()
    await expect(page.getByText('Danke, Ihr Auftrag ist bei uns.')).toBeVisible()
    await expect(page.getByText('Eine Bestätigung haben wir an max.mustermann@example.at geschickt.')).toBeVisible()
    // AUT-3882: the next step and the PDF are there right after the approval.
    await expect(page.getByText('Wir melden uns wegen des Termins.')).toBeVisible()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'PDF speichern' }).click()
    expect((await download).suggestedFilename()).toMatch(/\.pdf$/)
    await testInfo.attach('approval-next-steps-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })

    await page.reload()
    const banner = page.getByTestId('recorded-decision')
    await expect(banner).toContainText('Sie haben die Arbeiten am')
    await expect(banner).toContainText('beauftragt')
    await expect(page.getByText('Sommerreifen 205/55 R16')).toBeVisible()
    await expect(page.getByText('264,00').first()).toBeVisible()
    await expect(page.getByText(/abgelaufen oder wurde bereits verwendet/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Nicht beauftragen' })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('approval-link-decided-approved-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  // AUT-3899: the server stores the approval, the response never reaches the phone.
  test('approve with a lost response: the page reads the link again and shows the stored decision', async ({ page }, testInfo) => {
    await open375(page)
    // A common phone height: the tap happens far below the place where the result appears.
    await page.setViewportSize({ width: 375, height: 667 })
    let decided = false
    await page.route('**/api/public/estimate-approvals/**', async (route) => {
      if (route.request().method() === 'POST') {
        decided = true
        return route.abort()
      }
      const view = createMockPublicEstimateView(
        decided ? { decision: { decision: 'APPROVED', decided_at: DECIDED_AT } } : {},
      )
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(view) })
    })

    await page.goto(`/approve/${TOKEN}`)
    await page.getByRole('checkbox', { name: /Hinweise gelesen/ }).click()
    await page.getByRole('checkbox', { name: /unverbindliche Erklärung/ }).click()
    await page.getByLabel('Vorname').fill('Max')
    await page.getByLabel('Nachname').fill('Mustermann')
    await page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' }).click()

    await expect(page.getByTestId('recorded-decision')).toContainText('beauftragt')
    await expect(page.getByTestId('recorded-decision')).toBeInViewport({ ratio: 1 })
    await expect(page.getByText(/konnte nicht geladen werden/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' })).toHaveCount(0)
    await testInfo.attach('approval-lost-response-recovered-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })

  // AUT-4239: a private customer's remote order, then the withdrawal on the same link. The texts are fake on purpose.
  test('remote order without early start, then withdraw in two steps', async ({ page }, testInfo) => {
    const errors = trackErrors(page)
    await open375(page)
    const texts = {
      information: ['FAKE information paragraph'],
      instruction: ['FAKE instruction paragraph'],
      modelForm: ['FAKE model form paragraph'],
      earlyStartConsent: 'FAKE early start request',
    }
    const open = {
      ends_at: '2026-12-21T23:00:00.000Z',
      open: true,
      withdrawn_at: null,
      receipt_email: false,
      order_number: 'WO-2026-0805',
      plate: 'W-805-AT',
      customer_name: 'Max Mustermann',
      receipt_address: 'm***@example.at',
    }
    let decided = false
    let withdrawnAt: string | null = null
    let orderBody: unknown = null
    await page.route('**/api/public/estimate-approvals/**', async (route) => {
      const url = route.request().url()
      const post = route.request().method() === 'POST'
      const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
      if (url.endsWith('/withdrawal')) {
        if (post) withdrawnAt = '2026-12-07T08:30:00.000Z'
        const withdrawal = withdrawnAt ? { ...open, open: false, withdrawn_at: withdrawnAt, receipt_email: true } : open
        return json({ withdrawal: decided ? withdrawal : null })
      }
      if (post) {
        decided = true
        orderBody = route.request().postDataJSON()
        return json({ decision: 'APPROVED', decided_at: DECIDED_AT, confirmation_email: 'max.mustermann@example.at' })
      }
      return json(
        createMockPublicEstimateView(
          decided
            ? { decision: { decision: 'APPROVED', decided_at: DECIDED_AT } }
            : { distance_contract: { text_sha256: 'fake-sha', de: texts, en: null } },
        ),
      )
    })

    await page.goto(`/approve/${TOKEN}`)
    await expect(page.getByText('FAKE instruction paragraph')).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'FAKE early start request' })).not.toBeChecked()
    await page.getByRole('checkbox', { name: /Hinweise gelesen/ }).click()
    await page.getByRole('checkbox', { name: /unverbindliche Erklärung/ }).click()
    const order = page.getByRole('button', { name: 'Zahlungspflichtig beauftragen' })
    await expect(order).toBeEnabled()
    await testInfo.attach('public-estimate-distance-terms-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
    await order.click()
    await expect(page.getByText('Danke, Ihr Auftrag ist bei uns.')).toBeVisible()
    expect(orderBody).toMatchObject({ withdrawal_text_sha256: 'fake-sha', early_start_requested: false })

    // The same link later: still without a login.
    await page.reload()
    await page.getByRole('button', { name: 'Vertrag widerrufen' }).click()
    await page.getByRole('button', { name: 'Widerruf bestätigen' }).click()
    await expect(page.getByTestId('withdrawal-receipt')).toContainText('Widerruf eingegangen am 07.12.2026, 09:30 Uhr.')
    await expect(page.getByText('Wir melden uns wegen des Termins.')).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('public-estimate-withdrawal-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })
})
