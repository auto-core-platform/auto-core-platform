import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { json, mockConsentPage } from './utils/consent-page-mock'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }

/**
 * AUT-2815: "Marketing widerrufen" revokes every granted purpose and channel (E-Mail, SMS, Telefon) in one go.
 * The API is mocked; the backend contract is covered by the specs in apps/core-api. Customer data is synthetic.
 */

const CUSTOMER_ID = 'cust-revoke-001'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const C = deCustomers.consent
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
] as const

type State = { granted: Set<string>; revision: number; events: Array<Record<string, unknown>> }

const newState = (granted: string[]): State => ({ granted: new Set(granted), revision: 3, events: [] })

async function openConsent(page: Page, state: State, viewport: (typeof VIEWPORTS)[number]) {
  await mockNoLegacyDocuments(page)
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await page.setViewportSize(viewport)
  await mockConsentPage(page, {
    customerId: CUSTOMER_ID,
    legalEntityId: LE_ID,
    signatureOptions: { connection: 'READY', tablets: [], tabletsUnavailable: false, defaultClientId: null, customerHasEmail: true },
    revision: () => state.revision,
    isGranted: (purpose, channel) => state.granted.has(`${purpose}|${channel}`),
    privacyControllers: () => [{ controllerLegalEntityId: LE_ID, controllerName: 'Demo GmbH', customerType: 'PRIVATE', currentVersion: null, paperVersions: [], newVersionOpen: false, receipts: [], requests: [] }],
    history: () => [],
  })
  await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-events`)), async (r) => {
    const body = r.request().postDataJSON() as Record<string, unknown>
    if (body.expected_revision !== state.revision) return r.fulfill(json({ message: 'Stale communication state revision.' }, 409))
    state.revision += 1
    state.events.push(body)
    if (body.status === 'REVOKED') state.granted.delete(`${String(body.purpose)}|${String(body.channel)}`)
    return r.fulfill(json({ id: `ev-${state.revision}`, channel: body.channel, purpose: body.purpose, status: body.status, sequence: state.revision, revision: state.revision }, 201))
  })
  await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
  await expect(page.getByTestId('consent-preferences-matrix')).toBeVisible()
}

test.describe('Kunde → Einwilligungen: Marketing widerrufen (AUT-2815)', () => {
  for (const viewport of VIEWPORTS) {
    test.describe(`${viewport.width}px`, () => {
      test('WHEN the advisor revokes all THEN E-Mail, SMS and Telefon are revoked and the toast says "Widerruf gespeichert"', async ({ page }, testInfo) => {
        const state = newState(['NEWSLETTER|EMAIL', 'NEWSLETTER|SMS', 'PICKERL_REMINDER|PHONE'])
        await openConsent(page, state, viewport)

        await page.getByRole('button', { name: C.recordRevoke }).click()
        const dialog = page.getByRole('dialog')
        const boxes = dialog.getByRole('checkbox')
        await expect(boxes).toHaveCount(3)
        for (const box of await boxes.all()) await expect(box).toBeChecked()
        await expect(dialog).toBeInViewport()
        await testInfo.attach(`consent-revoke-dialog-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

        await dialog.getByRole('button', { name: C.confirmRevoke }).click()
        await expect(page.locator('[data-sonner-toast]').filter({ hasText: C.revoked })).toBeVisible()
        await expect(page.getByRole('dialog')).toBeHidden()
        expect(state.events.map((event) => `${String(event.purpose)}|${String(event.channel)}|${String(event.status)}`)).toEqual([
          'PICKERL_REMINDER|PHONE|REVOKED',
          'NEWSLETTER|EMAIL|REVOKED',
          'NEWSLETTER|SMS|REVOKED',
        ])
        expect(state.granted.size).toBe(0)
        await expect(page.getByTestId('consent-preferences-matrix').getByRole('img', { name: C.yes })).toHaveCount(0)
        await expect(page.getByRole('button', { name: C.recordRevoke })).toBeDisabled()
        await expect(page.locator('#consent-revoke-reason')).toHaveText(C.revokeNoneGranted)
        await testInfo.attach(`consent-revoked-all-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      test('WHEN no consent is granted THEN the revoke action is disabled and names the reason', async ({ page }, testInfo) => {
        const state = newState([])
        await openConsent(page, state, viewport)

        await expect(page.getByRole('button', { name: C.recordRevoke })).toBeDisabled()
        await expect(page.locator('#consent-revoke-reason')).toHaveText(C.revokeNoneGranted)
        expect(state.events).toEqual([])
        await page.locator('#consent-revoke-reason').scrollIntoViewIfNeeded()
        await expect(page.locator('#consent-revoke-reason')).toBeInViewport()
        await testInfo.attach(`consent-revoke-disabled-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      test('WHEN the save fails THEN an error is shown and the granted consents stay', async ({ page }, testInfo) => {
        const state = newState(['NEWSLETTER|SMS'])
        await openConsent(page, state, viewport)
        state.revision = 99 // the server moved on: the event is rejected as stale

        await page.getByRole('button', { name: C.recordRevoke }).click()
        await page.getByRole('dialog').getByRole('button', { name: C.confirmRevoke }).click()
        await expect(page.locator('[data-sonner-toast][data-type="error"]')).toBeVisible()
        await expect(page.getByRole('dialog')).toBeVisible()
        expect(state.granted.has('NEWSLETTER|SMS')).toBe(true)
        await testInfo.attach(`consent-revoke-error-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    })
  }
})
