import { test, expect, type Page, type TestInfo } from '@playwright/test'
import { AutoCorePage } from './pom/AutoCorePage'
import { createMockCustomer, createMockWorkshopOrder } from './utils/mock-factories'
import deWorkshop from '../../../locales/de/workshop.json' with { type: 'json' }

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
}

const READY_OPTIONS: Options = {
  connection: 'READY',
  tablets: [{ id: TABLET_ID, name: 'Tablet Annahme', active: true, type: 'CLIENT' }],
  tabletsUnavailable: false,
  defaultClientId: TABLET_ID,
  customerHasEmail: true,
}

const SENT_AT = '2026-10-10T08:05:00.000Z'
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
        }
      : null,
  }
}

function json(body: unknown, status = 200) {
  return { status, contentType: 'application/json', body: JSON.stringify(body) }
}

async function mockOrderPage(page: Page, state: MockState) {
  const order = createMockWorkshopOrder({ id: ORDER_ID, order_number: 'WO-2026-0815', status: 'INTAKE', vehicle_id: 'veh-est-1' })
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
  await route(`/api/signature-requests/${REQUEST_ID}/refresh`, async (r) => {
    // The mock sync: autosign reports the signature, ACP applies it and approves the version.
    state.requests = state.requests.map((request) => ({ ...request, ...state.refreshTo }))
    if (state.refreshTo?.status === 'SIGNED') state.versionStatus = 'APPROVED'
    await r.fulfill(json(state.requests[0]))
  })
}

async function openCard(page: Page, state: MockState, viewport: (typeof VIEWPORTS)[number]) {
  await page.setViewportSize(viewport)
  await mockOrderPage(page, state)
  await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)
  const section = page.getByTestId('estimate-signature')
  await expect(section).toBeVisible()
  return section
}

async function attach(testInfo: TestInfo, name: string, body: Buffer) {
  await testInfo.attach(name, { body, contentType: 'image/png' })
}

function newState(overrides: Partial<MockState> = {}): MockState {
  return { versionStatus: 'SENT', requests: [], options: READY_OPTIONS, refreshTo: null, created: [], ...overrides }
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

        expect(state.created).toEqual([{ channel: 'TABLET', clientId: TABLET_ID }])
        await expect(section.getByTestId('signature-status')).toContainText('Zur Unterschrift gesendet')

        await section.getByRole('button', { name: SIGN.actions.refresh }).click()
        await expect(section.getByTestId('signature-status')).toContainText('Unterschrieben')
        await expect(section.getByTestId('signature-status')).toContainText('Maria Muster')
        await expect(section.getByRole('button', { name: SIGN.actions.signedPdf })).toBeVisible()
        await expect(page.getByText('Freigegeben – elektronisch unterschrieben (autosign)')).toBeVisible()
        await attach(testInfo, `autosign-signed-de-${viewport.width}`, await section.screenshot())
      })

      test('no connection for the company: the actions are disabled with the reason underneath', async ({ page }, testInfo) => {
        const section = await openCard(page, newState({ options: { ...READY_OPTIONS, connection: 'NONE', tablets: [] } }), viewport)

        const tabletButton = section.getByRole('button', { name: SIGN.actions.tablet })
        await expect(tabletButton).toBeDisabled()
        await expect(section.getByText(SIGN.reasons.noConnection).first()).toBeVisible()
        await expect(tabletButton).toHaveAccessibleDescription(SIGN.reasons.noConnection)
        await attach(testInfo, `autosign-no-connection-de-${viewport.width}`, await section.screenshot())
      })

      test('customer without email: the email link is disabled with a reason and handing over stays possible', async ({ page }, testInfo) => {
        const section = await openCard(page, newState({ options: { ...READY_OPTIONS, customerHasEmail: false } }), viewport)

        const emailButton = section.getByRole('button', { name: SIGN.actions.linkEmail })
        await expect(emailButton).toBeDisabled()
        await expect(emailButton).toHaveAccessibleDescription(SIGN.reasons.noEmail)
        await expect(section.getByText(SIGN.reasons.noEmail)).toBeVisible()
        await expect(section.getByRole('button', { name: SIGN.actions.handout })).toBeEnabled()
        await attach(testInfo, `autosign-no-email-de-${viewport.width}`, await section.screenshot())
      })

      test('late signature: the warning banner names the next step', async ({ page }, testInfo) => {
        const late = signatureRequest({ status: 'CANCELLED', lateSignatureAt: SIGNED_AT, signedAt: SIGNED_AT, hasSignedDocument: true })
        const section = await openCard(page, newState({ requests: [late] }), viewport)

        const banner = section.getByTestId('signature-warning-late')
        await expect(banner).toContainText(SIGN.warning.late.title)
        await expect(banner).toContainText(SIGN.warning.late.next)
        await attach(testInfo, `autosign-late-signature-de-${viewport.width}`, await section.screenshot())
      })

      test('TECH opens the order: no estimate card and no signature actions', async ({ page }, testInfo) => {
        await page.addInitScript(() => window.localStorage.setItem('e2e-active-role', 'TECH'))
        await page.setViewportSize(viewport)
        await mockOrderPage(page, newState({ requests: [signatureRequest()] }))
        // The mechanic view of the order reads its measurements; empty lists are enough here.
        await page.route(/\/api\/(workshop-orders|tyre-sets|vehicles)\//, (route) => route.fulfill(json([])))
        await new AutoCorePage(page, 'Order').navigate(`/workshop/orders/${ORDER_ID}`)

        await expect(page.getByRole('main')).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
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
