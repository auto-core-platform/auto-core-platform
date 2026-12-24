import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse } from './utils/mock-factories'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { mockErasureStatus } from './utils/mock-erasure-status'
import { collectFlowErrors } from './helpers/flow-errors'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }

/**
 * AUT-2816: a customer without email cannot be granted an email consent; a stored grant without contact point is
 * marked "Ohne Wirkung" in the history. The API is mocked; the backend rule is covered in apps/core-api. Synthetic data.
 */

const CUSTOMER_ID = 'cust-consent-no-email'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const AT = '2026-10-10T09:30:00.000Z'
const C = deCustomers.consent
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
] as const

const UNRELATED_ERROR = /api\/(saved-views|auth\/scope-context|finance\/legacy-open-items)|Failed to load resource/

const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })

async function openConsent(page: Page, viewport: (typeof VIEWPORTS)[number], email: string | null, withStoredGrant: boolean) {
  const route = (path: string | RegExp, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  const all = collectFlowErrors(page)
  // Unmocked shell calls (saved views, scope context, legacy open items) are not part of this flow; their 502s and the
  // matching generic resource-load console lines are dropped, every other console or API error counts.
  const errors = { get current() { return all.filter((e) => !UNRELATED_ERROR.test(e)) } }
  await mockNoLegacyDocuments(page)
  await mockErasureStatus(page, CUSTOMER_ID)
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await page.setViewportSize(viewport)
  const detail = { ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Maria', last_name: 'Huber', email }), phone: null, communication_controller_legal_entity_ids: [LE_ID] }
  await route('/api/me/sites', (r) => r.fulfill(json([{ id: 'site-1', code: 'S1', name: 'Site 1', legalEntityId: LE_ID, legalEntityName: 'Demo GmbH' }])))
  await route(/\/api\/tyre-sets\/by-customer\/.*/, (r) => r.fulfill(json([])))
  await route(`/api/customers/${CUSTOMER_ID}`, (r) => r.fulfill(json(detail)))
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/(activity|notes)`), (r) => r.fulfill(json({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })))
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations`), (r) => r.fulfill(json({ controllers: [] })))
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-preferences`), (r) =>
    r.fulfill(
      json({
        customer_id: CUSTOMER_ID,
        controller_legal_entity_id: LE_ID,
        controller_legal_entity_name: 'Demo GmbH',
        revision: 2,
        processing_status: 'ACTIVE',
        // one granted SMS consent keeps "Marketing widerrufen" enabled (AUT-2815: revoke is blocked without a granted consent)
        preferences: [{ channel: 'SMS', purpose: 'NEWSLETTER', effective_status: 'GRANTED', allowed: true, reason: 'ALLOWED' }],
      }),
    ),
  )
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-history`), (r) => {
    const stored = { id: 'ev-1', channel: 'EMAIL', purpose: 'NEWSLETTER', status: 'GRANTED', sequence: 1, recorded_at: AT, occurred_at: AT, source: 'PROFILE', revoked_at: null, text_version: null, text_snapshot: null, signature_request_id: null, has_contact_point: false }
    const data = withStoredGrant ? [stored] : []
    return r.fulfill(json({ data, meta: { total: data.length, page: 1, pageSize: 25, pageCount: 1 } }))
  })
  await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
  return errors
}

async function shot(page: Page, testInfo: TestInfo, name: string) {
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Kunde → Einwilligungen ohne E-Mail (AUT-2816)', () => {
  for (const viewport of VIEWPORTS) {
    test.describe(`${viewport.width}px`, () => {
      test('WHEN the customer has no email THEN (without phone too) grant is disabled with the reason underneath and the link jumps to the contact card', async ({ page }, testInfo) => {
        const errors = await openConsent(page, viewport, null, false)
        const grant = page.getByRole('button', { name: 'Marketing-Einwilligung erfassen' })
        await expect(grant).toBeDisabled()
        await expect(grant).toHaveAccessibleDescription(C.noContact)
        await expect(page.getByTestId('disabled-reason')).toHaveText(C.noContact)
        await expect(page.getByRole('button', { name: 'Marketing widerrufen' })).toBeEnabled()
        await grant.scrollIntoViewIfNeeded()
        await shot(page, testInfo, `consent-no-email-grant-disabled-de-${viewport.width}`)
        await page.getByRole('button', { name: C.goToContact }).click()
        await expect(page.locator('#customer-email-field')).toBeInViewport()
        expect(errors.current).toEqual([])
        await shot(page, testInfo, `consent-no-email-email-field-jump-de-${viewport.width}`)
      })

      test('WHEN the customer has an email THEN grant is enabled and no reason is shown', async ({ page }, testInfo) => {
        const errors = await openConsent(page, viewport, 'maria.huber@example.com', false)
        const grant = page.getByRole('button', { name: 'Marketing-Einwilligung erfassen' })
        await expect(grant).toBeEnabled()
        await grant.scrollIntoViewIfNeeded()
        await expect(page.getByTestId('disabled-reason')).toHaveCount(0)
        expect(errors.current).toEqual([])
        await shot(page, testInfo, `consent-with-email-grant-enabled-de-${viewport.width}`)
      })

      test('WHEN an old grant has no contact point THEN the history marks it as without effect', async ({ page }, testInfo) => {
        const errors = await openConsent(page, viewport, null, true)
        const mark = page.getByTestId('consent-event-no-effect').filter({ visible: true }).first()
        await expect(mark).toHaveText(C.noEffect)
        await mark.scrollIntoViewIfNeeded()
        expect(errors.current).toEqual([])
        await shot(page, testInfo, `consent-history-no-effect-de-${viewport.width}`)
      })
    })
  }
})
