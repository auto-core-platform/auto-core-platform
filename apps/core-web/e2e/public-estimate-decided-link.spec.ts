import { test, expect, type Page } from '@playwright/test'
import { createMockPublicEstimateView } from './utils/mock-factories'
import { trackErrors } from './utils/track-errors'

/**
 * AUT-1924: the approval link stays readable after the customer decided, and expired or replaced estimates
 * answer with their own text. The API is mocked; the backend contract is covered in apps/core-api.
 */

const TOKEN = 'C'.repeat(43)
const DECIDED_AT = '2026-12-06T06:12:00.000Z'
const GONE_EXPIRED = { code: 'ESTIMATE_APPROVAL_EXPIRED', message: 'x' }
const GONE_SUPERSEDED = { code: 'ESTIMATE_APPROVAL_SUPERSEDED', message: 'x' }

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
      if (route.request().method() === 'POST') {
        decided = true
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ decision: 'APPROVED', decided_at: DECIDED_AT }),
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
    await page.getByLabel('Vollständiger Name').fill('Max Mustermann')
    await page.getByRole('button', { name: 'Kostenvoranschlag annehmen' }).click()
    await expect(page.getByText('Vielen Dank. Ihre Entscheidung wurde gespeichert.')).toBeVisible()

    await page.reload()
    const banner = page.getByTestId('recorded-decision')
    await expect(banner).toContainText('Sie haben diesen Kostenvoranschlag am')
    await expect(banner).toContainText('angenommen')
    await expect(page.getByText('Sommerreifen 205/55 R16')).toBeVisible()
    await expect(page.getByText('264,00').first()).toBeVisible()
    await expect(page.getByText(/abgelaufen oder wurde bereits verwendet/)).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Kostenvoranschlag annehmen' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Ablehnen' })).toHaveCount(0)
    expect(errors).toEqual([])
    await testInfo.attach('approval-link-decided-approved-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  test('a declined link shows the decline read-only', async ({ page }, testInfo) => {
    await open375(page)
    await page.route('**/api/public/estimate-approvals/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(createMockPublicEstimateView({ decision: { decision: 'DECLINED', decided_at: DECIDED_AT } })),
      }),
    )

    await page.goto(`/approve/${TOKEN}`)
    await expect(page.getByTestId('recorded-decision')).toContainText('abgelehnt')
    await expect(page.getByRole('button', { name: 'Kostenvoranschlag annehmen' })).toHaveCount(0)
    await testInfo.attach('approval-link-decided-declined-de-375', {
      body: await page.screenshot({ fullPage: true }),
      contentType: 'image/png',
    })
  })

  for (const [name, body, text] of [
    ['expired', GONE_EXPIRED, 'Dieser Kostenvoranschlag ist abgelaufen.'],
    ['superseded', GONE_SUPERSEDED, 'Es gibt eine neuere Version dieses Kostenvoranschlags.'],
  ] as const) {
    test(`a ${name} link shows its own message`, async ({ page }, testInfo) => {
      await open375(page)
      await page.route('**/api/public/estimate-approvals/**', (route) =>
        route.fulfill({ status: 410, contentType: 'application/json', body: JSON.stringify(body) }),
      )

      await page.goto(`/approve/${TOKEN}`)
      await expect(page.getByText(text)).toBeVisible()
      await expect(page.getByText(/bereits verwendet/)).toHaveCount(0)
      await testInfo.attach(`approval-link-${name}-de-375`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      })
    })
  }
})
