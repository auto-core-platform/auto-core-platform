import { expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from '../pom/AutoCorePage'
import { mockErasureStatus } from './mock-erasure-status'
import { createMockCustomerDetailResponse } from './mock-factories'

/** Shared mock of the customer consent tab (`/customers/:id?tab=consent`); the backend contract lives in apps/core-api. */

export const CONSENT_PURPOSES = ['PICKERL_REMINDER', 'SERVICE_REMINDER', 'REVIEW_REQUEST', 'SEASONAL_OFFERS', 'NEWSLETTER'] as const
export const CONSENT_CHANNELS = ['EMAIL', 'SMS', 'PHONE'] as const

export const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

type PreferenceRow = Record<string, unknown>

export type ConsentPageMock = {
  customerId: string
  legalEntityId: string
  /** Matrix rows: the granted ones carry `GRANTED`; every other cell is "no consent". */
  isGranted: (purpose: string, channel: string) => boolean
  /** Extra fields of a granted row (e.g. source and signature request). */
  grantedExtras?: (purpose: string, channel: string) => PreferenceRow
  revision: () => number
  history: () => unknown[]
  privacyControllers: () => unknown[]
  signatureOptions: unknown
}

export function consentPreferenceRows(mock: Pick<ConsentPageMock, 'isGranted' | 'grantedExtras'>): PreferenceRow[] {
  return CONSENT_PURPOSES.flatMap((purpose) =>
    CONSENT_CHANNELS.map((channel) => {
      const granted = mock.isGranted(purpose, channel)
      return {
        channel,
        purpose,
        effective_status: granted ? 'GRANTED' : null,
        allowed: granted,
        reason: granted ? 'ALLOWED' : 'MARKETING_PERMISSION_MISSING',
        ...(granted ? mock.grantedExtras?.(purpose, channel) : {}),
      }
    }),
  )
}

export async function mockConsentPage(page: Page, mock: ConsentPageMock) {
  const { customerId, legalEntityId } = mock
  const route = (path: string | RegExp, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  const detail = {
    ...createMockCustomerDetailResponse({ id: customerId, first_name: 'Maria', last_name: 'Huber', email: 'maria.huber@example.com' }),
    communication_controller_legal_entity_ids: [legalEntityId],
  }
  await route('/api/me/sites', (r) => r.fulfill(json([{ id: 'site-1', code: 'S1', name: 'Site 1', legalEntityId, legalEntityName: 'Demo GmbH' }])))
  await mockErasureStatus(page, customerId)
  await route(/\/api\/tyre-sets\/by-customer\/.*/, (r) => r.fulfill(json([])))
  await route(`/api/customers/${customerId}`, (r) => r.fulfill(json(detail)))
  await route(new RegExp(`/api/customers/${customerId}/(activity|notes)`), (r) => r.fulfill(json({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })))
  await route(new RegExp(`/api/customers/${customerId}/privacy-declarations/signature-options`), (r) => r.fulfill(json(mock.signatureOptions)))
  await route(new RegExp(`/api/customers/${customerId}/privacy-declarations$`), (r) => r.fulfill(json({ controllers: mock.privacyControllers() })))
  await route(new RegExp(`/api/customers/${customerId}/communication-preferences`), (r) =>
    r.fulfill(
      json({
        customer_id: customerId,
        controller_legal_entity_id: legalEntityId,
        controller_legal_entity_name: 'Demo GmbH',
        revision: mock.revision(),
        processing_status: 'ACTIVE',
        preferences: consentPreferenceRows(mock),
      }),
    ),
  )
  await route(new RegExp(`/api/customers/${customerId}/communication-history`), (r) => {
    const data = mock.history()
    return r.fulfill(json({ data, meta: { total: data.length, page: 1, pageSize: 25, pageCount: 1 } }))
  })
}

/** Scrolls the evidence into view, then attaches the viewport as a named screenshot. */
export async function shot(page: Page, locator: ReturnType<Page['locator']>, testInfo: TestInfo, name: string) {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(locator).toBeInViewport()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}
