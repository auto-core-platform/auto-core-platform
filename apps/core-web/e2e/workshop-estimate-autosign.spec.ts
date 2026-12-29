import { test, expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }
import deCommon from '../../../locales/de/common.json' with { type: 'json' }

/**
 * AUT-2735: the KVA card sends the estimate to autosign (tablet or link) and shows status, proof and history. The API
 * is mocked like the other estimate specs; the backend contract is covered by the specs in apps/core-api.
 */

const ORDER_ID = 'order-est-autosign'
const VERSION_ID = 'v1'
const REQUEST_ID = '11111111-1111-4111-8111-111111111111'
const TABLET_ID = '22222222-2222-4222-8222-222222222222'
const SIGN = deWorkshop.estimateSignature
const VIEWPORTS = [
  { width: 375, height: 812 },
  { width: 1280, height: 900 },
] as const

type RequestStatus = 'PREPARING' | 'SENT' | 'PARTIALLY_SIGNED' | 'SIGNED' | 'EXPIRED' | 'CANCELLED' | 'FAILED'
type MockRequest = Record<string, unknown> & { status: RequestStatus; channel: string }

type Options = {
  connection: 'READY' | 'PAUSED' | 'NONE'
  tablets: Array<{ id: string; name: string; active: boolean; type: 'CLIENT' | 'GROUP' }>
  tabletsUnavailable: boolean
  defaultClientId: string | null
  customerHasEmail: boolean
}

type MockState = {
  versionStatus: 'SENT' | 'APPROVED'
  requests: MockRequest[]
  options: Options
  refreshTo: Partial<MockRequest> | null
  created: unknown[]
  linkPosts: string[]
}

const READY_OPTIONS: Options = {
  connection: 'READY',
  tablets: [{ id: TABLET_ID, name: 'Tablet Annahme', active: true, type: 'CLIENT' }],
  tabletsUnavailable: false,
  defaultClientId: TABLET_ID,
  customerHasEmail: true,
}

const SENT_AT = '2026-10-10T08:05:00.000Z'
/** Synthetic signing link of the mock; the real one comes only from the POST signing-link route. */
const SIGNING_URL = 'https://sign.example.test/s/mock-handout-token'
const SIGNED_AT = '2026-10-10T09:30:00.000Z'

function signatureRequest(overrides: Partial<MockRequest> = {}): MockRequest {
  return {
    id: REQUEST_ID,
    kind: 'WORKSHOP_ESTIMATE',
    channel: 'TABLET',
    status: 'SENT',
    cancelReason: null,
    recipientEmail: null,
    signeeName: null,
    createdAt: SENT_AT,
    sentAt: SENT_AT,
    signedAt: null,
    expiredAt: null,
    cancelledAt: null,
    lateSignatureAt: null,
    integrityAlertAt: null,
    lastObservedAt: SENT_AT,
    lastErrorType: null,
    lastErrorCode: null,
    remindCount: 0,
    lastRemindedAt: null,
    hasSignedDocument: false,
    ...overrides,
  }
}

function versionSummary(state: MockState) {
  const approved = state.versionStatus === 'APPROVED'
  return {
    id: VERSION_ID,
    version: 1,
    status: state.versionStatus,
    sent_at: SENT_AT,
    valid_from: SENT_AT,
    valid_until: '2026-10-24T08:05:00.000Z',
    total_net: '180.00',
    total_tax: '36.00',
    total_gross: '216.00',
    snapshot_sha256: 'b'.repeat(64),
    legal_text_version: 'kv-legal-de-v1',
    retain_until: null,
    legal_hold: false,
    pdf_generated_at: SENT_AT,
    pdf_generation_error: null,
    approval: approved
      ? {
          id: 'approval-1',
          channel: 'AUTOSIGN',
          decision: 'APPROVED',
          decided_at: SIGNED_AT,
          amount_quoted_gross: '216.00',
          customer_reaction: null,
          note: null,
          recorded_by_user_id: null,
          recorded_by_name: null,
          recorded_at: SIGNED_AT,
          customer_name: null,
        }
      : null,
  }
}

function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

async function mockOrderPage(page: Page, state: MockState) {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0815', status: 'INTAKE' })
  const route = (path: string, handler: Parameters<Page['route']>[1]) => page.route(AutoCorePage.apiRouteMatcher(path), handler)
  await route(`/api/workshop/orders/${ORDER_ID}`, (r) => r.fulfill(json(order)))
  await route(`/api/workshop/orders/${ORDER_ID}/estimates`, (r) =>
    r.fulfill(
      json({
        data: [
          {
            id: 'est-autosign-1',
            workshop_order_id: ORDER_ID,
            estimate_number: 'KV-2026-0815',
            year: 2026,
            created_at: '2026-10-10T08:00:00.000Z',
            versions: [versionSummary(state)],
            overrun_warning: null,
            send_enabled: true,
            overrun_threshold_pct: '15.00',
          },
        ],
      }),
    ),
  )
  await route(`/api/workshop/orders/${ORDER_ID}/communications`, (r) => r.fulfill(json({ data: [] })))
  await route(`/api/customers/${createMockCustomer().id}`, (r) => r.fulfill(json(createMockCustomer())))
  await route(`/api/workshop/estimates/${VERSION_ID}/signature-requests`, async (r) => {
    if (r.request().method() === 'POST') {
      state.created.push(r.request().postDataJSON())
      const body = r.request().postDataJSON() as { channel: string }
      state.requests = [signatureRequest({ channel: body.channel }), ...state.requests]
      await r.fulfill(json(state.requests[0], 201))
      return
    }
    await r.fulfill(json(state.requests))
  })
  await route(`/api/workshop/estimates/${VERSION_ID}/signature-options`, (r) => r.fulfill(json(state.options)))
  await route(`/api/signature-requests/${REQUEST_ID}/signing-link`, async (r) => {
    state.linkPosts.push(r.request().method())
    await r.fulfill(json({ url: SIGNING_URL }))
  })
  await route(`/api/signature-requests/${REQUEST_ID}/refresh`, async (r) => {
    // The mock sync: autosign reports the signature, ACP applies it and approves the version.
    state.requests = state.requests.map((request) => ({ ...request, ...state.refreshTo }))
    if (state.refreshTo?.status === 'SIGNED') state.versionStatus = 'APPROVED'
    await r.fulfill(json(state.requests[0]))
  })
}

/** The endpoints of the mechanic shell and its tyre report, with the shapes the mechanic specs use. */
async function mockMechanicOrderView(page: Page) {
  const route = (path: string, body: unknown) => page.route(AutoCorePage.apiRouteMatcher(path), (r) => r.fulfill(json(body)))
  for (const path of ['/api/me/sites', '/api/saved-views']) await route(path, [])
  await route('/api/mechanic/queue', { data: [] })
  await route(`/api/workshop-orders/${ORDER_ID}/tyre-measurements`, { data: [], total: 0, page: 1, limit: 20 })
  await route(`/api/workshop-orders/${ORDER_ID}/tyre-measurements/media`, { data: [] })
  await route('/api/hr/me/clock', { state: 'CLOCKED_IN', timezone: 'Europe/Vienna', lastEvent: null, todayEvents: [] })
}

async function openOrder(page: Page, state: MockState, viewport: (typeof VIEWPORTS)[number]) {
  await page.setViewportSize(viewport)
  await mockOrderPage(page, state)
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
}

async function openCard(page: Page, state: MockState, viewport: (typeof VIEWPORTS)[number]) {
  await openOrder(page, state, viewport)
  const section = page.getByTestId('estimate-signature')
  await expect(section).toBeVisible()
  return section
}

async function attach(testInfo: TestInfo, name: string, body: Buffer) {
  await testInfo.attach(name, { body, contentType: 'image/png' })
}

/**
 * A viewport screenshot of the section with its action block (buttons and reason lines, the THEN state of every
 * scenario) centred, so neither the sticky header nor the fixed totals bar covers it. A viewport shot instead of an
 * element clip: the order page scrolls, and a clip computed before the scroll settles can miss the section. The shot
 * is taken only once the whole action block and `mustShow` are in the viewport.
 */
async function sectionShot(section: Locator, mustShow: Locator[] = []): Promise<Buffer> {
  const actions = section.getByTestId('signature-actions')
  await actions.evaluate((element) => element.scrollIntoView({ block: 'center', behavior: 'instant' }))
  await expect(actions).toBeInViewport({ ratio: 1 })
  for (const locator of mustShow) await expect(locator).toBeInViewport()
  return section.page().screenshot()
}

function newState(overrides: Partial<MockState> = {}): MockState {
  return { versionStatus: 'SENT', requests: [], options: READY_OPTIONS, refreshTo: null, created: [], linkPosts: [], ...overrides }
}

async function expectTouchTarget(locator: ReturnType<Page['locator']>) {
  expect((await locator.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(43.5)
}

test.describe('KVA card: autosign signature (AUT-2735)', () => {
  for (const viewport of VIEWPORTS) {
    test.describe(`${viewport.width}px`, () => {
      test('tablet request ends signed: the card shows the status and the PDF without a reload', async ({ page }, testInfo) => {
        const state = newState({ refreshTo: { status: 'SIGNED', signedAt: SIGNED_AT, signeeName: 'Maria Muster', hasSignedDocument: true } })
        const section = await openCard(page, state, viewport)

        const tabletButton = section.getByRole('button', { name: SIGN.actions.tablet })
        await expectTouchTarget(tabletButton)
        await tabletButton.click()
        const dialog = page.getByRole('dialog')
        await expect(dialog.getByRole('radio', { name: new RegExp('Tablet Annahme') })).toBeChecked()
        await attach(testInfo, `autosign-tablet-dialog-de-${viewport.width}`, await page.screenshot())
        await dialog.getByRole('button', { name: SIGN.tablet.send }).click()

        await expect.poll(() => state.created).toEqual([{ channel: 'TABLET', clientId: TABLET_ID }])
        await expect(section.getByTestId('signature-status')).toContainText('Zur Unterschrift gesendet')

        await section.getByRole('button', { name: SIGN.actions.refresh }).click()
        await expect(section.getByTestId('signature-status')).toContainText('Unterschrieben')
        await expect(section.getByTestId('signature-status')).toContainText('Maria Muster')
        await expect(section.getByRole('button', { name: SIGN.actions.signedPdf })).toBeVisible()
        await expect(page.getByText('Beauftragt – elektronisch unterschrieben (autosign)')).toBeVisible()
        // On the phone the toasts can appear under the resting pointer, and a hovered toast never times out.
        await page.mouse.move(0, 0)
        await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 15_000 })
        await attach(testInfo, `autosign-signed-de-${viewport.width}`, await sectionShot(section, [section.getByTestId('signature-status')]))
      })

      test('no connection for the company: the card stands without the signature section and its dead buttons', async ({ page }, testInfo) => {
        // The section waits for this answer, so it is what decides that nothing appears.
        const options = page.waitForResponse((response) => response.url().endsWith(`/estimates/${VERSION_ID}/signature-options`))
        await openOrder(page, newState({ options: { ...READY_OPTIONS, connection: 'NONE', tablets: [] } }), viewport)
        await (await options).finished()

        const version = page.locator('#estimate-version-1')
        await version.scrollIntoViewIfNeeded()
        await expect(version).toBeVisible()
        await expect(page.getByTestId('estimate-signature')).toHaveCount(0)
        for (const label of [SIGN.actions.tablet, SIGN.actions.linkEmail, SIGN.actions.handout]) {
          await expect(page.getByRole('button', { name: label })).toHaveCount(0)
        }
        await attach(testInfo, `autosign-no-connection-de-${viewport.width}`, await page.screenshot())
      })

      test('customer without email: the email link is disabled with a reason and handing over stays possible', async ({ page }, testInfo) => {
        const section = await openCard(page, newState({ options: { ...READY_OPTIONS, customerHasEmail: false } }), viewport)

        const emailButton = section.getByRole('button', { name: SIGN.actions.linkEmail })
        await expect(emailButton).toBeDisabled()
        await expect(emailButton).toHaveAccessibleDescription(SIGN.reasons.noEmail)
        await expect(section.getByText(SIGN.reasons.noEmail)).toBeVisible()
        await expect(section.getByRole('button', { name: SIGN.actions.handout })).toBeEnabled()
        await attach(
          testInfo,
          `autosign-no-email-de-${viewport.width}`,
          await sectionShot(section, [section.getByText(SIGN.reasons.noEmail), section.getByRole('button', { name: SIGN.actions.handout })]),
        )
      })

      test('late signature: the warning banner names the next step', async ({ page }, testInfo) => {
        const late = signatureRequest({ status: 'CANCELLED', lateSignatureAt: SIGNED_AT, signedAt: SIGNED_AT, hasSignedDocument: true })
        const section = await openCard(page, newState({ requests: [late] }), viewport)

        const banner = section.getByTestId('signature-warning-late')
        await expect(banner).toContainText(SIGN.warning.late.title)
        await expect(banner).toContainText(SIGN.warning.late.next)
        await attach(
          testInfo,
          `autosign-late-signature-de-${viewport.width}`,
          await sectionShot(section, [banner, section.getByRole('button', { name: SIGN.actions.evidence })]),
        )
      })

      test('signing link: shown once in the dialog as text and QR code, gone after closing', async ({ page }, testInfo) => {
        const state = newState({ requests: [signatureRequest({ channel: 'LINK_HANDOUT' })] })
        const section = await openCard(page, state, viewport)
        await expect(page.getByText(SIGNING_URL)).toHaveCount(0)

        await section.getByRole('button', { name: SIGN.actions.showLink }).click()
        const dialog = page.getByRole('dialog', { name: SIGN.link.title })
        await expect(dialog.getByTestId('signing-link-text')).toHaveText(SIGNING_URL)
        await expect(dialog.getByLabel(SIGN.link.qrLabel)).toBeVisible()
        await expect.poll(() => state.linkPosts).toEqual(['POST'])
        await attach(testInfo, `autosign-signing-link-dialog-de-${viewport.width}`, await page.screenshot())

        // The footer button; the corner X of the dialog has the same accessible name.
        await dialog.getByRole('button', { name: SIGN.link.close, exact: true }).first().click()
        await expect(dialog).toBeHidden()
        await expect(page.getByText(SIGNING_URL)).toHaveCount(0)
        expect(await page.content()).not.toContain(SIGNING_URL)
        await attach(testInfo, `autosign-signing-link-closed-de-${viewport.width}`, await sectionShot(section, [section.getByTestId('signature-status')]))
      })

      test('TECH opens the order: the tyre report, no estimate card and no signature actions', async ({ page }, testInfo) => {
        await page.addInitScript(() => {
          window.localStorage.setItem('e2e-active-role', 'TECH')
          window.localStorage.setItem('e2e-active-site-id', 'e2e-site-1')
        })
        await page.setViewportSize(viewport)
        await mockOrderPage(page, newState({ requests: [signatureRequest()] }))
        await mockMechanicOrderView(page)
        await new AutoCorePage(page, '').navigate(`/workshop/orders/${ORDER_ID}`)

        // The mechanic shell renders the tyre report under the order URL (MechanicTyreReportPage).
        await expect(page.getByText(deWorkshop.tyreReport.title, { exact: true }).first()).toBeVisible()
        await expect(page.getByText(deCommon.errorBoundary.unexpectedTitle)).toHaveCount(0)
        await expect(page.getByText(deWorkshop.estimateCard.title).first()).toHaveCount(0)
        await expect(page.getByTestId('estimate-signature')).toHaveCount(0)
        for (const label of Object.values(SIGN.actions)) {
          await expect(page.getByRole('button', { name: label, exact: true })).toHaveCount(0)
        }
        await attach(testInfo, `autosign-tech-no-actions-de-${viewport.width}`, await page.screenshot())
      })
    })
  }
})
