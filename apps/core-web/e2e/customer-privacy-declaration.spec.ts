import { test, expect, type Page } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomerDetailResponse, createMockCustomer } from './utils/mock-factories'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { DE_STATUS } from './helpers/de-enums'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

/**
 * AUT-2736: Kunde → Einwilligungen: card "Datenschutzerklärung", proof, history. The API is mocked; the backend
 * contract is covered by the specs in apps/core-api. Customer data is synthetic.
 */

const CUSTOMER_ID = 'cust-privacy-001'
const LE_ID = '33333333-3333-4333-8333-333333333333'
const TABLET_ID = '22222222-2222-4222-8222-222222222222'
const REQUEST_ID = '11111111-1111-4111-8111-111111111111'
const TEMPLATE_V1 = '44444444-4444-4444-8444-444444444444'
const TEMPLATE_V2 = '55555555-5555-4555-8555-555555555555'
const SIGNED_AT = '2026-10-10T09:30:00.000Z'
const SENT_AT = '2026-10-10T09:00:00.000Z'
const P = deCustomers.privacy
const SIGN = deWorkshop.estimateSignature
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
] as const

type Receipt = Record<string, unknown>
type State = {
  currentVersion: { templateVersionId: string; versionNumber: number; noticeTextVersion: string } | null
  newVersionOpen: boolean
  receipts: Receipt[]
  requests: Array<Record<string, unknown>>
  signed: boolean
  created: unknown[]
}

const OPTIONS = {
  connection: 'READY',
  tablets: [{ id: TABLET_ID, name: 'Tablet Annahme', active: true, type: 'CLIENT' }],
  tabletsUnavailable: false,
  defaultClientId: TABLET_ID,
  customerHasEmail: true,
}

const json = (body: unknown, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) })

function request(overrides: Record<string, unknown> = {}) {
  return {
    id: REQUEST_ID,
    status: 'SENT',
    channel: 'TABLET',
    templateVersionId: TEMPLATE_V1,
    createdAt: SENT_AT,
    sentAt: SENT_AT,
    signedAt: null,
    cancelReason: null,
    integrityAlert: false,
    ...overrides,
  }
}

function receipt(versionNumber: number, templateVersionId: string): Receipt {
  return {
    id: `receipt-${versionNumber}`,
    templateVersionId,
    versionNumber,
    noticeTextVersion: `v${versionNumber}`,
    language: 'de',
    suppliedAt: SIGNED_AT,
    deliveryChannel: 'TABLET',
    signatureRequestId: REQUEST_ID,
    fields: [],
  }
}

function newState(overrides: Partial<State> = {}): State {
  return {
    currentVersion: { templateVersionId: TEMPLATE_V1, versionNumber: 1, noticeTextVersion: 'v1' },
    newVersionOpen: false,
    receipts: [],
    requests: [],
    signed: false,
    created: [],
    ...overrides,
  }
}

type Mocks = { revoked?: boolean }

async function mockCustomerPage(page: Page, state: State, mocks: Mocks = {}) {
  const route = (path: string | RegExp, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  const detail = { ...createMockCustomerDetailResponse({ id: CUSTOMER_ID, first_name: 'Maria', last_name: 'Huber', email: 'maria.huber@example.com' }), communication_controller_legal_entity_ids: [LE_ID] }
  await route('/api/me/sites', (r) => r.fulfill(json([{ id: 'site-1', code: 'S1', name: 'Site 1', legalEntityId: LE_ID, legalEntityName: 'Demo GmbH' }])))
  await route(/\/api\/tyre-sets\/by-customer\/.*/, (r) => r.fulfill(json([])))
  await route(`/api/customers/${CUSTOMER_ID}`, (r) => r.fulfill(json(detail)))
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/(activity|notes)`), (r) => r.fulfill(json({ data: [], meta: { nextCursor: null, hasNextPage: false, limit: 25 } })))
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations/signature-options`), (r) => r.fulfill(json(OPTIONS)))
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations/signature-requests`), async (r) => {
    state.created.push(r.request().postDataJSON())
    state.requests = [request(), ...state.requests]
    await r.fulfill(json(state.requests[0], 201))
  })
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations$`), (r) =>
    r.fulfill(
      json({
        controllers: [
          {
            controllerLegalEntityId: LE_ID,
            controllerName: 'Demo GmbH',
            customerType: 'PRIVATE',
            currentVersion: state.currentVersion,
            newVersionOpen: state.newVersionOpen,
            receipts: state.receipts,
            requests: state.requests,
          },
        ],
      }),
    ),
  )
  await route(`/api/signature-requests/${REQUEST_ID}/refresh`, async (r) => {
    // The mock sync: autosign reports the signature, ACP applies it.
    state.signed = true
    state.requests = state.requests.map((entry) => ({ ...entry, status: 'SIGNED', signedAt: SIGNED_AT }))
    state.receipts = [receipt(1, TEMPLATE_V1)]
    await r.fulfill(json(state.requests[0]))
  })
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-preferences`), (r) =>
    r.fulfill(
      json({
        customer_id: CUSTOMER_ID,
        controller_legal_entity_id: LE_ID,
        controller_legal_entity_name: 'Demo GmbH',
        revision: 2,
        processing_status: 'ACTIVE',
        preferences: ['PICKERL_REMINDER', 'SERVICE_REMINDER', 'REVIEW_REQUEST', 'SEASONAL_OFFERS', 'NEWSLETTER'].flatMap((purpose) =>
          ['EMAIL', 'SMS', 'PHONE'].map((channel) => {
            const granted = state.signed && !mocks.revoked && purpose === 'PICKERL_REMINDER' && channel === 'EMAIL'
            return {
              channel,
              purpose,
              effective_status: granted ? 'GRANTED' : null,
              allowed: granted,
              reason: granted ? 'ALLOWED' : 'MARKETING_PERMISSION_MISSING',
              source: granted ? 'SIGNATURE' : null,
              signature_request_id: granted ? REQUEST_ID : null,
            }
          }),
        ),
      }),
    ),
  )
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/communication-history`), (r) => {
    const grant = { id: 'ev-1', channel: 'EMAIL', purpose: 'PICKERL_REMINDER', status: 'GRANTED', sequence: 1, recorded_at: SIGNED_AT, occurred_at: SIGNED_AT, source: 'SIGNATURE', revoked_at: null, text_version: 'v1', text_snapshot: null, signature_request_id: REQUEST_ID }
    const revoke = { id: 'ev-2', channel: 'EMAIL', purpose: 'PICKERL_REMINDER', status: 'REVOKED', sequence: 2, recorded_at: '2026-10-11T08:00:00.000Z', occurred_at: '2026-10-11T08:00:00.000Z', source: 'PROFILE', revoked_at: null, text_version: null, text_snapshot: null, signature_request_id: null }
    const data = mocks.revoked ? [revoke, grant] : state.signed ? [grant] : []
    return r.fulfill(json({ data, meta: { total: data.length, page: 1, pageSize: 25, pageCount: 1 } }))
  })
}

async function openConsent(page: Page, state: State, viewport: (typeof VIEWPORTS)[number], mocks: Mocks = {}) {
  await mockNoLegacyDocuments(page)
  await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
  await page.setViewportSize(viewport)
  await mockCustomerPage(page, state, mocks)
  await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
  const card = page.getByTestId('customer-privacy-card')
  await expect(card).toBeVisible()
  return card
}

async function shot(page: Page, locator: ReturnType<Page['locator']>, testInfo: import('@playwright/test').TestInfo, name: string) {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(locator).toBeInViewport()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Kunde → Einwilligungen: Datenschutzerklärung (AUT-2736)', () => {
  for (const viewport of VIEWPORTS) {
    test.describe(`${viewport.width}px`, () => {
      test('WHEN signed at the tablet and synced THEN the card shows Fassung and date and the matrix names autosign as source', async ({ page }, testInfo) => {
        const state = newState()
        const card = await openConsent(page, state, viewport)

        await expect(card.getByTestId('privacy-status')).toHaveText(P.status.never)
        await expect(card.getByRole('button', { name: P.actions.tablet })).toBeEnabled()
        await card.getByRole('button', { name: P.actions.tablet }).click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('radio', { name: /Tablet Annahme/ })).toBeChecked()
        await dialog.getByRole('button', { name: SIGN.tablet.send }).click()
        expect(state.created).toEqual([{ controllerLegalEntityId: LE_ID, channel: 'TABLET', clientId: TABLET_ID }])
        await expect(card.getByTestId('privacy-status')).toContainText('Anfrage offen seit')

        await card.getByRole('button', { name: P.actions.refresh }).click()
        await expect(card.getByTestId('privacy-status')).toContainText('Aktuell: Fassung v1 unterschrieben am')
        await expect(card.getByRole('button', { name: P.actions.signedPdf })).toBeVisible()
        const sources = page.getByTestId('consent-signature-sources')
        await expect(sources).toContainText('Unterschrift (autosign)')
        await expect(page.getByTestId('consent-preferences-matrix').getByRole('img', { name: deCustomers.consent.yes })).toHaveCount(1)
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
        await shot(page, card, testInfo, `privacy-signed-de-${viewport.width}`)
        await shot(page, sources, testInfo, `privacy-matrix-source-de-${viewport.width}`)
      })

      test('WHEN a new Fassung needs a new signature THEN the card says so and the list filter finds the customer', async ({ page }, testInfo) => {
        const state = newState({
          currentVersion: { templateVersionId: TEMPLATE_V2, versionNumber: 2, noticeTextVersion: 'v2' },
          newVersionOpen: true,
          receipts: [receipt(1, TEMPLATE_V1)],
          signed: true,
        })
        const card = await openConsent(page, state, viewport)
        await expect(card.getByTestId('privacy-status')).toContainText(P.status.newVersionOpen)
        await shot(page, card, testInfo, `privacy-new-version-de-${viewport.width}`)

        const stale = createMockCustomer({ id: CUSTOMER_ID, first_name: 'Maria', last_name: 'Huber' })
        const other = createMockCustomer({ id: 'cust-other', first_name: 'Anna', last_name: 'Aktuell' })
        const requests = await mockCursorList(page, {
          path: '/api/customers',
          rows: [stale, other],
          filterRows: (rows, params) => (params.get('privacy_stale') === 'true' ? rows.filter((row) => row.id === CUSTOMER_ID) : rows),
        })
        await page.goto('/customers')
        await expect(page.getByText('Anna Aktuell')).toBeVisible()
        await page.getByTestId('customer-privacy-stale-filter').click()
        await expect(page.getByText('Anna Aktuell')).toBeHidden()
        await expect(page.getByText('Maria Huber')).toBeVisible()
        expect(requests.list.some((url) => url.searchParams.get('privacy_stale') === 'true')).toBe(true)
        await testInfo.attach(`privacy-stale-filter-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      test('WHEN the advisor revoked the consent THEN the history shows the signed grant with its Fassung and then the revocation', async ({ page }, testInfo) => {
        const state = newState({ receipts: [receipt(1, TEMPLATE_V1)], signed: true, requests: [request({ status: 'SIGNED', signedAt: SIGNED_AT })] })
        const card = await openConsent(page, state, viewport, { revoked: true })
        await expect(card.getByTestId('privacy-status')).toContainText('Aktuell: Fassung v1')
        const panel = page.getByRole('tabpanel')
        await expect(panel.getByTestId('consent-receipt-detail').first()).toContainText(P.timeline.receiptNote)
        const text = await panel.innerText()
        // Ledger order: the revocation comes before (newer than) the signed grant, the receipt belongs to the grant.
        const revokedAt = text.indexOf(DE_STATUS.REVOKED)
        const grantedAt = text.indexOf(DE_STATUS.GRANTED, revokedAt)
        expect(revokedAt).toBeGreaterThan(-1)
        expect(grantedAt).toBeGreaterThan(revokedAt)
        await expect(panel.getByText('Fassung v1').first()).toBeVisible()
        await shot(page, page.getByTestId('consent-receipt-detail').first(), testInfo, `privacy-history-de-${viewport.width}`)
      })

      test('WHEN no template is published for the customer type THEN "DSGVO unterschreiben" is disabled with the reason underneath', async ({ page }, testInfo) => {
        const card = await openConsent(page, newState({ currentVersion: null }), viewport)
        for (const label of [P.actions.tablet, P.actions.linkEmail, P.actions.handout]) {
          const button = card.getByRole('button', { name: label })
          await expect(button).toBeDisabled()
          await expect(button).toHaveAccessibleDescription(P.reasons.noTemplate)
        }
        await expect(card.getByText(P.reasons.noTemplate)).toHaveCount(1)
        await expect(card.getByText(P.reasons.noTemplate)).toBeVisible()
        await shot(page, card, testInfo, `privacy-no-template-de-${viewport.width}`)
      })

      test('anti-criteria: the notice is shown as information, nothing is pre-selected', async ({ page }, testInfo) => {
        const card = await openConsent(page, newState(), viewport)
        await card.getByRole('button', { name: P.infoHintLabel ?? P.hintLabel }).click()
        await expect(page.getByText(P.infoText)).toBeVisible()
        await expect(card.getByRole('checkbox')).toHaveCount(0)
        await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
        await testInfo.attach(`privacy-info-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    })
  }

  test('WHEN the member has no access to consent THEN the card and its actions are absent', async ({ page }, testInfo) => {
    await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'TECH'))
    await mockNoLegacyDocuments(page)
    await mockCustomerPage(page, newState())
    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
    await expect(page.getByTestId('customer-privacy-card')).toHaveCount(0)
    for (const label of Object.values(P.actions)) await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(0)
    await testInfo.attach('privacy-no-access-de-1280', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
