import { execFileSync } from 'node:child_process'
import { test, expect, type Page } from '@playwright/test'
import deSettings from '../../../locales/de/settings.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import { gotoWithReadySession } from './harness.ts'

/**
 * Collects what the "no new console or network errors" criterion forbids. Requests cancelled by a navigation
 * (ERR_ABORTED) are not failures, and the React "script tag" warning predates this flow (app shell, not this page).
 */
const KNOWN_SHELL_WARNING = 'Encountered a script tag while rendering React component'

function watchBrowserErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes(KNOWN_SHELL_WARNING)) {
      errors.push(`console: ${message.text()}`)
    }
  })
  page.on('requestfailed', (request) => {
    if (request.failure()?.errorText !== 'net::ERR_ABORTED') errors.push(`requestfailed: ${request.url()}`)
  })
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()}: ${response.url()}`)
  })
  return errors
}

/** The code the customer would read in the mail: taken from the outbox row of the full-stack database. */
function readCodeFromOutbox(email: string): string {
  return execFileSync(
    'npm',
    ['run', '--silent', 'e2e-fullstack:read-booking-otp', '--workspace=core-api', '--', email],
    { cwd: new URL('../../..', import.meta.url).pathname, env: process.env, encoding: 'utf8' },
  ).trim()
}

test.describe('Full-stack online booking confirmation code (AUT-1876)', () => {
  test('book on /book/<slug> → code from the outbox → request shows under /workshop/booking-requests', async ({
    page,
  }, testInfo) => {
    const copy = deWorkshop.publicBooking
    const email = `otp-${Date.now()}@example.com`
    await gotoWithReadySession(page, '/settings/online-booking')
    await expect(page.getByTestId('online-booking-email-off')).toHaveCount(0)
    const toggle = page.getByRole('checkbox', { name: deSettings.onlineBooking.enabled })
    if (!(await toggle.isChecked())) await toggle.click()
    await expect(toggle).toBeChecked()
    const link = page.getByTestId('online-booking-link-value')
    await expect(link).toContainText('/book/')
    const slug = ((await link.textContent()) ?? '').split('/book/')[1]?.trim()
    expect(slug).toBeTruthy()

    const errors = watchBrowserErrors(page)
    await page.setViewportSize({ width: 375, height: 800 })
    await page.goto(`/book/${slug}`)
    await page.getByRole('radio').first().check()
    // The last listed slot: the earliest ones belong to the Cmd+K command flow, which books the same bay.
    const slot = page.locator('[data-testid="booking-slots"] button[aria-pressed]').last()
    await expect(slot).toBeVisible()
    await slot.click()
    await page.getByLabel(copy.fields.name, { exact: true }).fill('Erika Otp')
    await page.getByLabel(copy.fields.email, { exact: true }).fill(email)
    await page.getByLabel(copy.fields.plate, { exact: true }).fill('W-OTP1X')
    await page.getByRole('button', { name: copy.submit, exact: true }).click()

    await expect(page.getByLabel(copy.fields.code, { exact: true })).toBeVisible()
    await page.getByLabel(copy.fields.code, { exact: true }).fill(readCodeFromOutbox(email))
    await page.getByRole('button', { name: copy.verify, exact: true }).click()
    await expect(page.getByTestId('booking-done')).toBeVisible()
    expect(errors).toEqual([])

    const staffErrors = watchBrowserErrors(page)
    // The 375px shell hides the tenant name, so the page itself is the readiness signal here.
    await page.goto('/workshop/booking-requests')
    await expect(page.getByRole('heading', { name: deWorkshop.bookingRequests.title })).toBeVisible()
    await expect(page.getByText('Erika Otp')).toBeVisible()
    expect(staffErrors).toEqual([])
    await testInfo.attach('booking-request-from-otp-de-375', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  })
})
