import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer } from './utils/mock-factories'
import { json, mockConsentPage, shot } from './utils/consent-page-mock'
import { mockCursorList } from './utils/cursor-list-mock'
import { mockNoLegacyDocuments } from './utils/mock-no-legacy-documents'
import { DE_STATUS } from './helpers/de-enums'
import deCustomers from '../../../locales/de/customers.json' with { type: 'json' }
import enCustomers from '../../../locales/en/customers.json' with { type: 'json' }
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deEnums from '../../../locales/de/enums.json' with { type: 'json' }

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
  paperVersions?: unknown[]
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
    errorType: null,
    integrityAlert: false,
    ...overrides,
  }
}

const PAPER_VERSION = {
  templateVersionId: TEMPLATE_V1,
  noticeTextVersion: 'v1',
  consents: [{ purpose: 'PICKERL_REMINDER', channel: 'EMAIL', text: 'Pickerl-Erinnerung per E-Mail.' }],
}

function paperReceipt(): Receipt {
  return { ...receipt(1, TEMPLATE_V1), id: 'receipt-paper', source: 'PAPER', deliveryChannel: null, signatureRequestId: null, recordedByName: 'Sabine Berger' }
}

const SCAN_FILE = { name: 'unterschrieben.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 scan') }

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
    source: 'SIGNATURE',
    recordedByName: null,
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

type Mocks = { revoked?: boolean; language?: 'de' | 'en'; signatureOptions?: unknown; customerType?: 'PRIVATE' | 'COMPANY' }

async function mockCustomerPage(page: Page, state: State, mocks: Mocks = {}) {
  const route = (path: string | RegExp, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  await mockConsentPage(page, {
    customerId: CUSTOMER_ID,
    legalEntityId: LE_ID,
    signatureOptions: mocks.signatureOptions ?? OPTIONS,
    revision: () => 2,
    isGranted: (purpose, channel) => state.signed && !mocks.revoked && purpose === 'PICKERL_REMINDER' && channel === 'EMAIL',
    grantedExtras: () => ({ source: 'SIGNATURE', signature_request_id: REQUEST_ID }),
    privacyControllers: () => [
      {
        controllerLegalEntityId: LE_ID,
        controllerName: 'Demo GmbH',
        customerType: mocks.customerType ?? 'PRIVATE',
        currentVersion: state.currentVersion,
        paperVersions: state.paperVersions ?? (state.currentVersion ? [PAPER_VERSION] : []),
        newVersionOpen: state.newVersionOpen,
        receipts: state.receipts,
        requests: state.requests,
      },
    ],
    history: () => {
      const grant = { id: 'ev-1', channel: 'EMAIL', purpose: 'PICKERL_REMINDER', status: 'GRANTED', sequence: 1, recorded_at: SIGNED_AT, occurred_at: SIGNED_AT, source: 'SIGNATURE', revoked_at: null, text_version: 'v1', text_snapshot: null, signature_request_id: REQUEST_ID }
      const revoke = { id: 'ev-2', channel: 'EMAIL', purpose: 'PICKERL_REMINDER', status: 'REVOKED', sequence: 2, recorded_at: '2026-10-11T08:00:00.000Z', occurred_at: '2026-10-11T08:00:00.000Z', source: 'PROFILE', revoked_at: null, text_version: null, text_snapshot: null, signature_request_id: null }
      // A saved paper writes its ticked consent into the same ledger (AUT-2833).
      if (state.receipts.some((entry) => entry.source === 'PAPER')) {
        return [{ ...grant, id: 'ev-paper', source: 'PAPER', signature_request_id: null }]
      }
      return mocks.revoked ? [revoke, grant] : state.signed ? [grant] : []
    },
  })
  await route(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations/signature-requests`), async (r) => {
    state.created.push(r.request().postDataJSON())
    state.requests = [request(), ...state.requests]
    await r.fulfill(json(state.requests[0], 201))
  })
  await route(`/api/signature-requests/${REQUEST_ID}/refresh`, async (r) => {
    // The mock sync: autosign reports the signature, ACP applies it.
    state.signed = true
    state.requests = state.requests.map((entry) => ({ ...entry, status: 'SIGNED', signedAt: SIGNED_AT }))
    state.receipts = [receipt(1, TEMPLATE_V1)]
    await r.fulfill(json(state.requests[0]))
  })
}

async function openConsent(page: Page, state: State, viewport: (typeof VIEWPORTS)[number], mocks: Mocks = {}) {
  await mockNoLegacyDocuments(page)
  await page.addInitScript((language) => window.localStorage.setItem('acp:ui-language', language), mocks.language ?? 'de')
  await page.setViewportSize(viewport)
  await mockCustomerPage(page, state, mocks)
  await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
  const card = page.getByTestId('customer-privacy-card')
  await expect(card).toBeVisible()
  return card
}

/** A literal part of a translated line: the text before its first placeholder. */
const start = (line: string) => line.split('{{')[0]

const ATTEMPTS = [
  { name: 'failed', overrides: { status: 'FAILED', channel: 'LINK_EMAIL', errorType: 'PROVIDER_EMAIL_FAILED' }, key: 'failed', reason: ['failureReason', 'PROVIDER_EMAIL_FAILED'] },
  { name: 'rejected', overrides: { status: 'FAILED', channel: 'LINK_HANDOUT', errorType: 'PROVIDER_REJECTED' }, key: 'rejected', reason: ['failureReason', 'PROVIDER_REJECTED'] },
  { name: 'expired', overrides: { status: 'EXPIRED', channel: 'LINK_EMAIL' }, key: 'expired', reason: null },
  { name: 'cancelled', overrides: { status: 'CANCELLED', channel: 'TABLET', cancelReason: 'WITHDRAWN' }, key: 'cancelled', reason: ['cancelReason', 'WITHDRAWN'] },
] as const

test.describe('Kunde → Einwilligungen: letzter Versuch (AUT-2829)', () => {
  for (const viewport of VIEWPORTS) {
    for (const attempt of ATTEMPTS) {
      for (const [language, copy] of [['de', deCustomers], ['en', enCustomers]] as const) {
        test(`WHEN the last request is ${attempt.name} THEN the card shows date, channel and reason (${language}, ${viewport.width}px)`, async ({ page }, testInfo) => {
          const card = await openConsent(page, newState({ requests: [request(attempt.overrides)] }), viewport, { language })
          const line = card.getByTestId('privacy-last-attempt')

          const texts = copy.privacy.attempt
          await expect(line).toContainText(start(texts[attempt.key]))
          await expect(line).toContainText(texts.channel[attempt.overrides.channel])
          await expect(line).toContainText(String(new Date(SENT_AT).getUTCFullYear()))
          if (attempt.reason) {
            const [group, code] = attempt.reason
            await expect(line).toContainText((texts[group] as Record<string, string>)[code])
            await expect(line).not.toContainText(code)
          }
          await expect(card.getByTestId('privacy-status')).toHaveText(copy.privacy.status.never)
          const resend = line.getByRole('button', { name: copy.privacy.actions.resend })
          await expect(resend).toBeEnabled()
          await expect.poll(async () => Math.round((await resend.boundingBox())?.height ?? 0)).toBeGreaterThanOrEqual(44)
          await line.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
          await testInfo.attach(`privacy-attempt-${attempt.name}-${language}-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
        })
      }
    }

    test(`WHEN "Neu senden" is pressed THEN a new request uses the same channel and the line disappears (${viewport.width}px)`, async ({ page }, testInfo) => {
      const state = newState({ requests: [request({ status: 'EXPIRED', channel: 'LINK_EMAIL' })] })
      const card = await openConsent(page, state, viewport)

      await card.getByRole('button', { name: P.actions.resend }).click()

      await expect(card.getByTestId('privacy-status')).toContainText('Anfrage offen seit')
      await expect(card.getByTestId('privacy-last-attempt')).toHaveCount(0)
      expect(state.created).toEqual([{ controllerLegalEntityId: LE_ID, channel: 'LINK_EMAIL' }])
      await card.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await testInfo.attach(`privacy-attempt-resent-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })

    test(`WHEN the customer signed after the failed attempt THEN no hint is shown (${viewport.width}px)`, async ({ page }, testInfo) => {
      const state = newState({ requests: [request({ status: 'FAILED' })], receipts: [receipt(1, TEMPLATE_V1)], signed: true })
      const card = await openConsent(page, state, viewport)

      await expect(card.getByTestId('privacy-status')).toContainText('Aktuell: Fassung v1')
      await expect(card.getByTestId('privacy-last-attempt')).toHaveCount(0)
      await expect(card.getByRole('button', { name: P.actions.resend })).toHaveCount(0)
      await card.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await testInfo.attach(`privacy-attempt-signed-later-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
    })
  }
})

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
          await expect(button).toHaveAccessibleDescription(P.reasons.noTemplate.PRIVATE)
        }
        await expect(card.getByText(P.reasons.noTemplate.PRIVATE)).toHaveCount(1)
        await expect(card.getByText(P.reasons.noTemplate.PRIVATE)).toBeVisible()
        await testInfo.attach(`privacy-no-template-de-${viewport.width}`, { body: await card.screenshot(), contentType: 'image/png' })
      })

      test('WHEN the business template is missing THEN an admin gets the reason and a link to the settings', async ({ page }, testInfo) => {
        const card = await openConsent(page, newState({ currentVersion: null }), viewport, { customerType: 'COMPANY' })
        await expect(card.getByText(P.reasons.noTemplate.COMPANY)).toHaveCount(1)
        const link = card.getByRole('link', { name: P.template.setUp })
        await expect(link).toHaveAttribute('href', '/settings/autosign')
        expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44)
        await expect(card.getByText(P.template.askAdmin)).toHaveCount(0)
        await testInfo.attach(`privacy-no-business-template-admin-de-${viewport.width}`, { body: await card.screenshot(), contentType: 'image/png' })
      })

      test('WHEN the business template is missing THEN a service advisor reads "Administrator fragen" and gets no link', async ({ page }, testInfo) => {
        await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'SALES'))
        const card = await openConsent(page, newState({ currentVersion: null }), viewport, { customerType: 'COMPANY' })
        await expect(card.getByText(P.reasons.noTemplate.COMPANY)).toHaveCount(1)
        await expect(card.getByText(P.reasons.noTemplate.COMPANY)).toBeVisible()
        await expect(card.getByText(P.template.askAdmin)).toBeVisible()
        await expect(card.getByRole('link', { name: P.template.setUp })).toHaveCount(0)
        await testInfo.attach(`privacy-no-business-template-advisor-de-${viewport.width}`, { body: await card.screenshot(), contentType: 'image/png' })
      })

      test('WHEN autosign is not used THEN there is no privacy declaration card', async ({ page }, testInfo) => {
        await mockNoLegacyDocuments(page)
        await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'de'))
        await page.setViewportSize(viewport)
        await mockCustomerPage(page, newState())
        await page.route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations$`)), (r) => r.fulfill(json({ controllers: [] })))
        await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
        await expect(page.getByTestId('consent-preferences-matrix')).toBeVisible()
        await expect(page.getByTestId('customer-privacy-card')).toHaveCount(0)
        await testInfo.attach(`privacy-no-autosign-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      test('WHEN the UI is English THEN the missing business template is explained in English', async ({ page }, testInfo) => {
        await mockNoLegacyDocuments(page)
        await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
        await page.setViewportSize(viewport)
        await mockCustomerPage(page, newState({ currentVersion: null }), { customerType: 'COMPANY' })
        await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
        const card = page.getByTestId('customer-privacy-card')
        await expect(card.getByText(enCustomers.privacy.reasons.noTemplate.COMPANY)).toBeVisible()
        await expect(card.getByRole('link', { name: enCustomers.privacy.template.setUp })).toBeVisible()
        await testInfo.attach(`privacy-no-business-template-en-${viewport.width}`, { body: await card.screenshot(), contentType: 'image/png' })
      })

      test('anti-criteria: the notice is shown as information, nothing is pre-selected', async ({ page }, testInfo) => {
        const card = await openConsent(page, newState(), viewport)
        await card.getByRole('button', { name: P.hintLabel }).click()
        await expect(page.getByText(P.infoText)).toBeVisible()
        await expect(card.getByRole('checkbox')).toHaveCount(0)
        await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0)
        await testInfo.attach(`privacy-info-hint-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })
    })
  }
})

/** Scrolls the evidence into view, then attaches the viewport as a named screenshot. */
async function paperShot(page: Page, locator: ReturnType<Page['locator']>, testInfo: TestInfo, name: string) {
  await locator.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(locator).toBeInViewport()
  await testInfo.attach(name, { body: await page.screenshot(), contentType: 'image/png' })
}

test.describe('Kunde → Einwilligungen: Unterschrift auf Papier (AUT-2833)', () => {
  const paperRoute = new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations/paper`)

  for (const viewport of VIEWPORTS) {
    test.describe(`${viewport.width}px`, () => {
      test('WHEN the connection is paused THEN a paper signature is recorded and the card names the source', async ({ page }, testInfo) => {
        const state = newState()
        const bodies: string[] = []
        const card = await openConsent(page, state, viewport, { signatureOptions: { ...OPTIONS, connection: 'PAUSED' } })
        await page.route(AutoCorePage.apiRouteMatcher(paperRoute), async (r) => {
          bodies.push(r.request().postDataBuffer()?.toString('latin1') ?? '')
          state.receipts = [paperReceipt()]
          await r.fulfill(json({ controllers: [] }, 201))
        })

        await expect(card.getByRole('button', { name: P.actions.tablet })).toBeDisabled()
        await card.getByRole('button', { name: P.actions.paper }).click()
        const dialog = page.getByRole('dialog')
        const save = dialog.getByRole('button', { name: P.paper.save })
        await expect(save).toBeDisabled()
        await expect(save).toHaveAccessibleDescription(P.paper.blocked.dateAndFile)
        await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0)
        await dialog.getByLabel(P.paper.date, { exact: true }).fill('02.01.2020')
        await expect(save).toHaveAccessibleDescription(P.paper.blocked.file)
        await testInfo.attach(`privacy-paper-blocked-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })

        await dialog.getByLabel(P.paper.file).setInputFiles(SCAN_FILE)
        await dialog.getByRole('checkbox').check()
        await expect(save).toBeEnabled()
        await expect(dialog.getByTestId('disabled-reason')).toHaveCount(0)
        await save.click()

        await expect(dialog).toBeHidden()
        await expect(card.getByTestId('privacy-status')).toContainText('Aktuell: Fassung v1 auf Papier unterschrieben am')
        expect(bodies).toHaveLength(1)
        expect(bodies[0]).toContain('PICKERL_REMINDER:EMAIL')
        expect(bodies[0]).toContain('2020-01-02')
        expect(bodies[0]).toContain('unterschrieben.pdf')
        const detail = page.getByTestId('consent-receipt-detail').first()
        await expect(detail).toContainText('Quelle: Papier – erfasst von Sabine Berger')
        // The signing day is named as such and has no time of day.
        const receiptRow = page.getByRole('tabpanel').locator('li, tr').filter({ has: detail })
        await expect(receiptRow).toContainText('Unterschrieben am 10.10.2026')
        await expect(receiptRow).not.toContainText('10.10.2026,')
        const entry = page
          .getByRole('tabpanel')
          .locator('li, tr')
          .filter({ has: page.getByTestId('consent-event-detail').getByText(P.source.paper) })
        await expect(entry).toContainText(deEnums.consentPurpose.PICKERL_REMINDER)
        await expect(entry).toContainText(DE_STATUS.GRANTED)
        await expect(entry).toContainText('Unterschrift (Papier)')
        await expect(detail.getByRole('button', { name: P.actions.paperProof })).toBeVisible()
        await expect(card.getByRole('button', { name: P.actions.signedPdf })).toHaveCount(0)
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
        await paperShot(page, card, testInfo, `privacy-paper-signed-de-${viewport.width}`)
        await paperShot(page, detail, testInfo, `privacy-paper-history-de-${viewport.width}`)
        await paperShot(page, entry, testInfo, `privacy-paper-history-entry-de-${viewport.width}`)
      })

      test('WHEN there is no autosign connection THEN "Vorlage drucken" opens the published PDF', async ({ page }, testInfo) => {
        const card = await openConsent(page, newState(), viewport, { signatureOptions: { ...OPTIONS, connection: 'NONE' } })
        const requested: string[] = []
        await page.context().route(AutoCorePage.apiRouteMatcher(new RegExp(`/api/customers/${CUSTOMER_ID}/privacy-declarations/template-pdf`)), async (r) => {
          requested.push(r.request().url())
          await r.fulfill({ status: 200, contentType: 'application/pdf', body: '%PDF-1.4 template' })
        })

        await expect(card.getByRole('button', { name: P.actions.paper })).toBeEnabled()
        await paperShot(page, card, testInfo, `privacy-paper-no-connection-de-${viewport.width}`)
        await card.getByRole('button', { name: P.actions.printTemplate }).click()
        await expect.poll(() => requested.length).toBe(1)
        expect(requested[0]).toContain(`controller_legal_entity_id=${LE_ID}`)
      })

      test('WHEN the server refuses the paper THEN the dialog stays open and says why', async ({ page }, testInfo) => {
        const card = await openConsent(page, newState(), viewport)
        await page.route(AutoCorePage.apiRouteMatcher(paperRoute), (r) =>
          r.fulfill(json({ code: 'PRIVACY_PAPER_ALREADY_RECORDED', message: 'recorded' }, 409)),
        )
        await card.getByRole('button', { name: P.actions.paper }).click()
        const dialog = page.getByRole('dialog')
        await dialog.getByLabel(P.paper.date, { exact: true }).fill('02.01.2020')
        await dialog.getByLabel(P.paper.file).setInputFiles(SCAN_FILE)
        await dialog.getByRole('button', { name: P.paper.save }).click()

        await expect(page.getByText(P.errors.PRIVACY_PAPER_ALREADY_RECORDED)).toBeVisible()
        await expect(dialog).toBeVisible()
        await testInfo.attach(`privacy-paper-refused-de-${viewport.width}`, { body: await page.screenshot(), contentType: 'image/png' })
      })

      test('WHEN no version was ever published THEN no paper action is offered', async ({ page }, testInfo) => {
        const card = await openConsent(page, newState({ currentVersion: null }), viewport)
        await expect(card.getByRole('button', { name: P.actions.tablet })).toBeVisible()
        await expect(card.getByRole('button', { name: P.actions.paper })).toHaveCount(0)
        await expect(card.getByRole('button', { name: P.actions.printTemplate })).toHaveCount(0)
        await paperShot(page, card, testInfo, `privacy-paper-unpublished-de-${viewport.width}`)
      })
    })
  }

  test('WHEN the UI is English THEN the save button says what is missing', async ({ page }, testInfo) => {
    await mockNoLegacyDocuments(page)
    await page.addInitScript(() => window.localStorage.setItem('acp:ui-language', 'en'))
    await page.setViewportSize(VIEWPORTS[0])
    await mockCustomerPage(page, newState())
    await page.goto(`/customers/${CUSTOMER_ID}?tab=consent`)
    await page.getByRole('button', { name: enCustomers.privacy.actions.paper }).click()

    const save = page.getByRole('dialog').getByRole('button', { name: enCustomers.privacy.paper.save })
    await expect(save).toHaveAccessibleDescription(enCustomers.privacy.paper.blocked.dateAndFile)
    await testInfo.attach('privacy-paper-blocked-en-375', { body: await page.screenshot(), contentType: 'image/png' })
  })
})
